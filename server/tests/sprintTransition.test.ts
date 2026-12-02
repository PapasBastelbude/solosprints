import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createManualTimeEntry, startFocusSession } from '../src/domain/focusEngine.js';
import { completeSprint, getSprintReport, getSprintWithDetails } from '../src/domain/sprintEngine.js';
import { createTestContext } from './testHelpers.js';

describe('Sprint Transition & Historical Immutability', () => {
  it('executes full Sprintwechsel acceptance scenario: 2 projects, 4 columns, carryover identity, double-submit idempotency, and renamed Done column immutability', async () => {
    const { db, app } = createTestContext();

    // Create 2 projects: Studium & 3D-Druck
    const p1 = await request(app).post('/api/v1/workspace/projects').send({ name: 'Studium' });
    const p2 = await request(app).post('/api/v1/workspace/projects').send({ name: '3D-Druck' });
    expect(p1.status).toBe(201);
    expect(p2.status).toBe(201);

    // Add 4th custom column "Wartet" (category: open)
    const colWartetRes = await request(app)
      .post('/api/v1/workspace/columns')
      .send({ name: 'Wartet', category: 'open' });
    expect(colWartetRes.status).toBe(201);
    const colWartet = colWartetRes.body;

    const colsRes = await request(app).get('/api/v1/workspace/columns');
    const cols = colsRes.body as Array<{ id: string; name: string; category: string }>;
    expect(cols).toHaveLength(4);
    const colOpen = cols.find((c) => c.name === 'To Do')!;
    const colProgress = cols.find((c) => c.category === 'in_progress')!;
    const colDone = cols.find((c) => c.category === 'done')!;

    // Create 4 tickets: 1 done, 1 in progress, 1 open, 1 waiting
    const tDone = (
      await request(app).post('/api/v1/work-items').send({
        title: 'Ticket Erledigt',
        projectId: p1.body.id,
        columnId: colDone.id,
        size: 'M',
      })
    ).body;
    const tProgress = (
      await request(app).post('/api/v1/work-items').send({
        title: 'Ticket In Arbeit',
        projectId: p2.body.id,
        columnId: colProgress.id,
        size: 'L',
      })
    ).body;
    const tOpen = (
      await request(app).post('/api/v1/work-items').send({
        title: 'Ticket Offen',
        projectId: p1.body.id,
        columnId: colOpen.id,
        size: 'S',
      })
    ).body;
    const tWaiting = (
      await request(app).post('/api/v1/work-items').send({
        title: 'Ticket Wartet',
        projectId: p2.body.id,
        columnId: colWartet.id,
        size: 'XS',
      })
    ).body;

    // Create and start Sprint 1
    const now = new Date('2026-11-10T10:00:00.000Z');
    const sprint1 = (
      await request(app)
        .post('/api/v1/sprints')
        .send({
          name: 'Sprint 1',
          goal: 'Woche abschließen',
          startDate: '2026-11-01T00:00:00.000Z',
          endDate: '2026-11-08T23:59:59.000Z',
          budgetMinutes: 360,
          bufferMinutes: 60,
          startImmediately: true,
        })
    ).body;

    for (const item of [tDone, tProgress, tOpen, tWaiting]) {
      await request(app)
        .post(`/api/v1/sprints/${sprint1.id}/items`)
        .send({ workItemId: item.id, addedType: 'planned' });
    }

    // Add manual time to tProgress in Sprint 1
    createManualTimeEntry(db, {
      workItemId: tProgress.id,
      durationSeconds: 1200,
      sprintId: sprint1.id,
      note: 'Vorbearbeitung',
    });

    // Start a focus session on tProgress to verify active-focus guard on sprint completion
    startFocusSession(db, {
      workItemId: tProgress.id,
      now: new Date('2026-11-10T10:00:00.000Z'),
    });

    const previewRes = await request(app).get(`/api/v1/sprints/${sprint1.id}/completion-preview`);
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.isPastEndDate).toBe(true);
    expect(previewRes.body.activeFocusSession).not.toBeNull();
    expect(previewRes.body.completedItems).toHaveLength(1);
    expect(previewRes.body.openItems).toHaveLength(3);

    // Calling complete without resolving activeFocusAction should fail with 409
    const blockedComplete = await request(app)
      .post(`/api/v1/sprints/${sprint1.id}/complete`)
      .send({
        idempotencyKey: 'key-1',
        carryoverDecisions: [],
        nextSprint: { mode: 'none' },
      });
    expect(blockedComplete.status).toBe(409);
    expect(blockedComplete.body.error).toBe('ACTIVE_FOCUS_SESSION');

    // Complete Sprint 1: carry over tProgress (with 45m remaining) and tWaiting; return tOpen to backlog
    const result = completeSprint(
      db,
      sprint1.id,
      {
        idempotencyKey: 'sprint1-finish-uuid',
        activeFocusAction: 'finish_and_book',
        goalAchieved: true,
        reviewNote: 'Guter Fortschritt',
        carryoverDecisions: [
          { workItemId: tProgress.id, action: 'carry_over', remainingMinutesOverride: 45 },
          { workItemId: tWaiting.id, action: 'carry_over' },
          { workItemId: tOpen.id, action: 'return_to_backlog' },
        ],
        nextSprint: {
          mode: 'create',
          name: 'Sprint 2',
          goal: 'Folgesprint',
          budgetMinutes: 360,
          bufferMinutes: 60,
        },
      },
      new Date('2026-11-10T10:10:00.000Z') // 10 min focus elapsed = 600s
    );

    expect(result.idempotentReplay).toBe(false);
    expect(result.completedSprint.status).toBe('completed');
    expect(result.nextSprint).not.toBeNull();
    expect(result.nextSprint!.status).toBe('active');
    expect(result.report.completedCount).toBe(1);
    expect(result.report.carriedOverCount).toBe(2);
    expect(result.report.returnedToBacklogCount).toBe(1);
    // 1200s manual + 600s focus = 1800s logged in Sprint 1
    expect(result.report.totalLoggedSeconds).toBe(1800);

    // Verify carried over tickets in Sprint 2 keep SAME identity, columnId, and remaining override
    const sprint2Details = getSprintWithDetails(db, result.nextSprint!.id);
    expect(sprint2Details.items.map((i) => i.id).sort()).toEqual(
      [tProgress.id, tWaiting.id].sort()
    );
    const carriedProgress = sprint2Details.items.find((i) => i.id === tProgress.id)!;
    expect(carriedProgress.columnId).toBe(colProgress.id);
    expect(carriedProgress.effectiveMinutes).toBe(45);

    // Verify Idempotent Replay (double tap with same key creates NO extra sprint/memberships)
    const replay = await request(app)
      .post(`/api/v1/sprints/${sprint1.id}/complete`)
      .send({
        idempotencyKey: 'sprint1-finish-uuid',
        carryoverDecisions: [
          { workItemId: tProgress.id, action: 'carry_over' },
          { workItemId: tWaiting.id, action: 'carry_over' },
        ],
        nextSprint: { mode: 'create', name: 'Duplicate Sprint' },
      });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);
    const allSprints = (await request(app).get('/api/v1/sprints')).body;
    expect(allSprints).toHaveLength(2);

    // Verify second attempt with DIFFERENT key is rejected
    const secondAttempt = await request(app)
      .post(`/api/v1/sprints/${sprint1.id}/complete`)
      .send({
        idempotencyKey: 'different-key',
        carryoverDecisions: [],
        nextSprint: { mode: 'none' },
      });
    expect(secondAttempt.status).toBe(409);

    // Rename Done column & move tProgress to renamed Done column in Sprint 2
    await request(app)
      .patch(`/api/v1/workspace/columns/${colDone.id}`)
      .send({ name: 'Fertiggestellt' });
    await request(app)
      .patch(`/api/v1/work-items/${tProgress.id}/move`)
      .send({ columnId: colDone.id });

    // Historical report for Sprint 1 MUST remain completely immutable!
    const reportAfter = getSprintReport(db, sprint1.id);
    const doneItemSnap = reportAfter.items.find((i) => i.workItemId === tDone.id)!;
    const progressItemSnap = reportAfter.items.find((i) => i.workItemId === tProgress.id)!;
    expect(doneItemSnap.finalColumnName).toBe('Done');
    expect(doneItemSnap.finalDisposition).toBe('completed');
    expect(progressItemSnap.finalColumnName).toBe('In Progress');
    expect(progressItemSnap.finalDisposition).toBe('carried_over');
  });

  it('persists custom next-sprint dates on completion, allows deleting completed sprints without losing tasks/time, and prunes history by days or sprints', async () => {
    const { db, app } = createTestContext();

    const tpl = (await request(app).get('/api/v1/sprints/templates')).body[0] as { id: string };
    const item = (
      await request(app).post('/api/v1/work-items').send({ title: 'Surviving Task' })
    ).body;

    // Create & start Sprint A
    const sprintA = (
      await request(app)
        .post('/api/v1/sprints')
        .send({
          name: 'Sprint A',
          startDate: '2026-09-01T00:00:00.000Z',
          endDate: '2026-09-07T23:59:59.000Z',
          budgetMinutes: 360,
          bufferMinutes: 60,
          startImmediately: true,
        })
    ).body;

    await request(app)
      .post(`/api/v1/sprints/${sprintA.id}/items`)
      .send({ workItemId: item.id, addedType: 'planned' });

    createManualTimeEntry(db, {
      workItemId: item.id,
      durationSeconds: 900,
      sprintId: sprintA.id,
    });

    // Completing with endDate < startDate must fail
    const badDateRes = await request(app)
      .post(`/api/v1/sprints/${sprintA.id}/complete`)
      .send({
        idempotencyKey: 'bad-date-key',
        carryoverDecisions: [{ workItemId: item.id, action: 'carry_over' }],
        nextSprint: {
          mode: 'create',
          name: 'Bad Dates',
          templateId: tpl.id,
          startDate: '2026-10-10T00:00:00.000Z',
          endDate: '2026-10-01T23:59:59.000Z',
        },
      });
    expect(badDateRes.status).toBe(400);
    expect(badDateRes.body.error).toBe('INVALID_SPRINT_DATES');

    // Complete Sprint A with custom 14-day dates overriding 7-day template
    const completeA = await request(app)
      .post(`/api/v1/sprints/${sprintA.id}/complete`)
      .send({
        idempotencyKey: 'complete-a-custom-dates',
        carryoverDecisions: [{ workItemId: item.id, action: 'carry_over' }],
        nextSprint: {
          mode: 'create',
          name: 'Sprint B Custom 14d',
          templateId: tpl.id,
          startDate: '2026-10-01T00:00:00.000Z',
          endDate: '2026-10-15T23:59:59.000Z',
        },
      });
    expect(completeA.status).toBe(200);
    const sprintB = completeA.body.nextSprint;
    expect(sprintB.startDate).toBe('2026-10-01T00:00:00.000Z');
    expect(sprintB.endDate).toBe('2026-10-15T23:59:59.000Z');

    // Complete Sprint B -> Sprint C (planned) + make one more planned draft
    const completeB = await request(app)
      .post(`/api/v1/sprints/${sprintB.id}/complete`)
      .send({
        idempotencyKey: 'complete-b',
        carryoverDecisions: [{ workItemId: item.id, action: 'carry_over' }],
        nextSprint: {
          mode: 'create',
          name: 'Sprint C Active',
          startDate: '2026-10-16T00:00:00.000Z',
          endDate: '2026-10-23T23:59:59.000Z',
        },
      });
    expect(completeB.status).toBe(200);
    const sprintC = completeB.body.nextSprint;

    // Set old completedAt timestamps cleanly for deterministic days/sprints pruning
    const oldTs = new Date(Date.now() - 45 * 86_400_000).toISOString();
    const recentTs = new Date(Date.now() - 3 * 86_400_000).toISOString();
    db.prepare('UPDATE sprints SET completedAt = ? WHERE id = ?').run(oldTs, sprintA.id);
    db.prepare('UPDATE sprints SET completedAt = ? WHERE id = ?').run(recentTs, sprintB.id);

    const plannedDraft = (
      await request(app)
        .post('/api/v1/sprints')
        .send({
          name: 'Planned Draft',
          startDate: '2026-11-01T00:00:00.000Z',
          endDate: '2026-11-08T23:59:59.000Z',
          budgetMinutes: 300,
          bufferMinutes: 30,
          startImmediately: false,
        })
    ).body;

    // Active sprint deletion must be rejected (409)
    const delActive = await request(app).delete(`/api/v1/sprints/${sprintC.id}`);
    expect(delActive.status).toBe(409);
    expect(delActive.body.error).toBe('CANNOT_DELETE_ACTIVE_SPRINT');

    // Prune older than 30 days (dryRun first) -> matches Sprint A only
    const dryDays = await request(app)
      .post('/api/v1/sprints/history/prune')
      .send({ mode: 'days', value: 30, dryRun: true });
    expect(dryDays.status).toBe(200);
    expect(dryDays.body.dryRun).toBe(true);
    expect(dryDays.body.count).toBe(1);
    expect(dryDays.body.deletedIds).toEqual([sprintA.id]);

    // Execute prune older than 30 days -> removes Sprint A while keeping tasks & time entries
    const execDays = await request(app)
      .post('/api/v1/sprints/history/prune')
      .send({ mode: 'days', value: 30, dryRun: false });
    expect(execDays.status).toBe(200);
    expect(execDays.body.count).toBe(1);

    const itemRes = await request(app).get(`/api/v1/work-items/${item.id}`);
    expect(itemRes.status).toBe(200);
    expect(itemRes.body.totalLoggedSeconds).toBe(900);

    // Prune keeping newest 0 completed sprints -> deletes Sprint B, leaves active Sprint C & Planned Draft untouched
    const execZeroSprints = await request(app)
      .post('/api/v1/sprints/history/prune')
      .send({ mode: 'sprints', value: 0, dryRun: false });
    expect(execZeroSprints.status).toBe(200);
    expect(execZeroSprints.body.deletedIds).toEqual([sprintB.id]);

    const remainingSprints = (await request(app).get('/api/v1/sprints')).body as Array<{
      id: string;
      status: string;
    }>;
    expect(remainingSprints.map((s) => s.id).sort()).toEqual([sprintC.id, plannedDraft.id].sort());

    // Delete a single completed sprint directly
    const sprintD = (
      await request(app)
        .post('/api/v1/sprints')
        .send({
          name: 'Draft To Complete & Delete',
          startDate: '2026-12-01T00:00:00.000Z',
          endDate: '2026-12-08T23:59:59.000Z',
          budgetMinutes: 300,
          bufferMinutes: 30,
          startImmediately: false,
        })
    ).body;
    await request(app).delete(`/api/v1/sprints/${plannedDraft.id}`);
    expect(sprintD.status).toBe('planned');
    // Force Sprint D to completed via direct state update to test single DELETE /:id on completed sprint
    db.prepare("UPDATE sprints SET status = 'completed' WHERE id = ?").run(sprintD.id);
    const delCompleted = await request(app).delete(`/api/v1/sprints/${sprintD.id}`);
    expect(delCompleted.status).toBe(200);
    expect(delCompleted.body.ok).toBe(true);
  });
});
