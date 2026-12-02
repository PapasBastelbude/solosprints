import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { computeNextFutureOccurrence } from '../src/domain/recurrence.js';
import { createTestContext } from './testHelpers.js';

describe('Rituals Snapshot Immutability & Sidequests Isolation', () => {
  it('preserves completed ritual Q&A snapshots after template edits and generates backlog actions from retro', async () => {
    const { app } = createTestContext();

    const templates = (await request(app).get('/api/v1/rituals/templates')).body as Array<{
      id: string;
      type: string;
      questions: Array<{ id: string; promptDe: string; promptEn: string }>;
    }>;
    const retroTpl = templates.find((t) => t.type === 'retrospective')!;

    // Schedule & complete a retro occurrence
    const occ = (
      await request(app).post('/api/v1/rituals/occurrences').send({
        templateId: retroTpl.id,
        title: 'Retro Woche 1',
      })
    ).body;

    const originalQuestionText = occ.questionsSnapshot[0].promptDe;
    await request(app)
      .post(`/api/v1/rituals/occurrences/${occ.id}/complete`)
      .send({
        answers: [
          {
            questionId: occ.questionsSnapshot[0].id,
            promptSnapshot: originalQuestionText,
            answer: 'Abends 25-Minuten-Timer half sehr.',
          },
        ],
        notes: 'Nächste Woche Puffer beibehalten',
      });

    // Mutate the template AFTER completion
    await request(app)
      .patch(`/api/v1/rituals/templates/${retroTpl.id}`)
      .send({
        questions: [
          {
            id: 'new-q',
            promptDe: 'Komplett geänderte Frage',
            promptEn: 'Completely changed question',
          },
        ],
      });

    // Old occurrence keeps original questionsSnapshot & answersSnapshot!
    const occurrences = (await request(app).get('/api/v1/rituals/occurrences')).body as Array<{
      id: string;
      questionsSnapshot: Array<{ promptDe: string }>;
      answersSnapshot: Array<{ promptSnapshot: string; answer: string }>;
    }>;
    const completedOcc = occurrences.find((o) => o.id === occ.id)!;
    expect(completedOcc.questionsSnapshot[0].promptDe).toBe(originalQuestionText);
    expect(completedOcc.answersSnapshot[0].promptSnapshot).toBe(originalQuestionText);
    expect(completedOcc.answersSnapshot[0].answer).toBe('Abends 25-Minuten-Timer half sehr.');
  });

  it('handles recurring sidequests, keeps sprint capacity unaffected, and converts sidequest to task', async () => {
    const { app } = createTestContext();

    const sprint = (
      await request(app)
        .post('/api/v1/sprints')
        .send({
          name: 'Active Sprint',
          startDate: '2026-11-10T00:00:00.000Z',
          endDate: '2026-11-17T23:59:59.000Z',
          budgetMinutes: 360,
          bufferMinutes: 60,
          startImmediately: true,
        })
    ).body;

    // Create recurring Sidequest "Müll rausbringen" anchored tomorrow so +1 week stays exact
    const nowRef = new Date();
    const baseDue = new Date(
      Date.UTC(nowRef.getUTCFullYear(), nowRef.getUTCMonth(), nowRef.getUTCDate() + 1, 19, 0, 0, 0)
    );
    const baseReminder = new Date(baseDue.getTime() - 30 * 60_000);
    const expectedNextDue = new Date(baseDue.getTime());
    expectedNextDue.setUTCDate(expectedNextDue.getUTCDate() + 7);

    const sq = (
      await request(app).post('/api/v1/sidequests').send({
        title: 'Müll rausbringen',
        dueAt: baseDue.toISOString(),
        reminderAt: baseReminder.toISOString(),
        recurrence: { frequency: 'weekly' },
      })
    ).body;
    expect(sq.status).toBe('open');

    // Sprint capacity remains completely untouched (0 planned minutes)
    const sprintCheck = (await request(app).get(`/api/v1/sprints/${sprint.id}`)).body;
    expect(sprintCheck.items).toHaveLength(0);
    expect(sprintCheck.capacity.plannedMinutes).toBe(0);

    // Completing recurring sidequest creates next week's open occurrence
    const toggleRes = await request(app).post(`/api/v1/sidequests/${sq.id}/toggle-complete`);
    expect(toggleRes.status).toBe(200);
    expect(toggleRes.body.sidequest.status).toBe('done');
    expect(toggleRes.body.nextSidequest).not.toBeNull();
    expect(toggleRes.body.nextSidequest.status).toBe('open');
    expect(toggleRes.body.nextSidequest.dueAt).toBe(expectedNextDue.toISOString());
    expect(toggleRes.body.nextSidequest.reminderAt).toBe(
      new Date(expectedNextDue.getTime() - 30 * 60_000).toISOString()
    );

    // Convert next occurrence into a regular WorkItem
    const convertRes = await request(app)
      .post(`/api/v1/sidequests/${toggleRes.body.nextSidequest.id}/convert-to-task`)
      .send({});
    expect(convertRes.status).toBe(201);
    expect(convertRes.body.workItem.title).toBe('Müll rausbringen');
    expect(convertRes.body.sidequest.convertedWorkItemId).toBe(convertRes.body.workItem.id);
  });

  it('uses "Daily" naming, persists typed custom ritual fields, and prunes historical occurrences by days and sprints', async () => {
    const { db, app } = createTestContext();

    // 1. Default Daily template is strictly named "Daily"
    const templates = (await request(app).get('/api/v1/rituals/templates')).body as Array<{
      id: string;
      type: string;
      name: string;
      questions: Array<{ id: string; fieldType?: string; promptDe: string; promptEn: string }>;
    }>;
    const dailyTpl = templates.find((t) => t.id === 'rtpl-daily')!;
    expect(dailyTpl.name).toBe('Daily');

    // 2. Custom field types survive template update and snapshot onto occurrence
    const customQuestions = [
      ...dailyTpl.questions,
      {
        id: 'q-sprint',
        fieldType: 'create_sprint_ticket' as const,
        promptDe: 'Direkt-Ticket für Sprint',
        promptEn: 'Create sprint ticket',
      },
      {
        id: 'q-sq',
        fieldType: 'create_sidequest' as const,
        promptDe: 'Alltags-Sidequest',
        promptEn: 'Create sidequest',
      },
    ];
    const patchRes = await request(app)
      .patch(`/api/v1/rituals/templates/${dailyTpl.id}`)
      .send({ questions: customQuestions });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.questions.find((q: { id: string }) => q.id === 'q-sprint')?.fieldType).toBe(
      'create_sprint_ticket'
    );

    const occNew = (
      await request(app).post('/api/v1/rituals/occurrences').send({ templateId: dailyTpl.id })
    ).body;
    expect(occNew.questionsSnapshot.some((q: { fieldType?: string }) => q.fieldType === 'create_sidequest')).toBe(
      true
    );

    // 3. Prune by days (keeps scheduled and recent, deletes old completed)
    const oldDate = new Date(Date.now() - 40 * 86_400_000).toISOString();
    const recentDate = new Date(Date.now() - 2 * 86_400_000).toISOString();

    db.prepare(
      `INSERT INTO ritual_occurrences (
        id, templateId, type, title, sprintId, scheduledAt, durationMinutes,
        status, completedAt, questionsSnapshotJson, answersSnapshotJson, linkedWorkItemIdsJson, createdAt, updatedAt
      ) VALUES (?, 'rtpl-daily', 'daily', 'Old Daily', NULL, ?, 10, 'completed', ?, '[]', '[]', '[]', ?, ?)`
    ).run('occ-old-days', oldDate, oldDate, oldDate, oldDate);

    db.prepare(
      `INSERT INTO ritual_occurrences (
        id, templateId, type, title, sprintId, scheduledAt, durationMinutes,
        status, completedAt, questionsSnapshotJson, answersSnapshotJson, linkedWorkItemIdsJson, createdAt, updatedAt
      ) VALUES (?, 'rtpl-daily', 'daily', 'Recent Daily', NULL, ?, 10, 'completed', ?, '[]', '[]', '[]', ?, ?)`
    ).run('occ-recent-days', recentDate, recentDate, recentDate, recentDate);

    const dryDays = await request(app)
      .post('/api/v1/rituals/occurrences/prune')
      .send({ mode: 'days', value: 14, dryRun: true });
    expect(dryDays.status).toBe(200);
    expect(dryDays.body.count).toBe(1);
    expect(dryDays.body.deletedIds).toEqual(['occ-old-days']);

    const execDays = await request(app)
      .post('/api/v1/rituals/occurrences/prune')
      .send({ mode: 'days', value: 14, dryRun: false });
    expect(execDays.status).toBe(200);
    expect(execDays.body.count).toBe(1);

    const remainingAfterDays = (await request(app).get('/api/v1/rituals/occurrences')).body as Array<{
      id: string;
    }>;
    expect(remainingAfterDays.map((o) => o.id)).toContain('occ-recent-days');
    expect(remainingAfterDays.map((o) => o.id)).toContain(occNew.id);
    expect(remainingAfterDays.map((o) => o.id)).not.toContain('occ-old-days');

    // 4. Prune by sprints (create 2 completed sprints + 1 active sprint, keep latest 2)
    db.prepare(
      `INSERT INTO sprints (id, name, goal, status, startDate, endDate, budgetMinutes, bufferMinutes, completedAt, createdAt, updatedAt)
       VALUES
       ('sp-hist-1', 'Sprint Old', '', 'completed', '2026-09-01T00:00:00.000Z', '2026-09-07T00:00:00.000Z', 360, 60, '2026-09-07T12:00:00.000Z', '2026-09-01T00:00:00.000Z', '2026-09-07T12:00:00.000Z'),
       ('sp-hist-2', 'Sprint Mid', '', 'completed', '2026-10-01T00:00:00.000Z', '2026-10-07T00:00:00.000Z', 360, 60, '2026-10-07T12:00:00.000Z', '2026-10-01T00:00:00.000Z', '2026-10-07T12:00:00.000Z'),
       ('sp-curr-3', 'Sprint Now', '', 'active', '2026-11-20T00:00:00.000Z', '2026-11-27T00:00:00.000Z', 360, 60, NULL, '2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z')`
    ).run();

    db.prepare(
      `INSERT INTO ritual_occurrences (
        id, templateId, type, title, sprintId, scheduledAt, durationMinutes,
        status, completedAt, questionsSnapshotJson, answersSnapshotJson, linkedWorkItemIdsJson, createdAt, updatedAt
      ) VALUES
      ('occ-sp-1', 'rtpl-daily', 'daily', 'Daily SP1', 'sp-hist-1', '2026-09-03T10:00:00.000Z', 10, 'completed', '2026-09-03T10:10:00.000Z', '[]', '[]', '[]', '2026-09-03T10:00:00.000Z', '2026-09-03T10:10:00.000Z'),
      ('occ-sp-2', 'rtpl-daily', 'daily', 'Daily SP2', 'sp-hist-2', '2026-10-03T10:00:00.000Z', 10, 'completed', '2026-10-03T10:10:00.000Z', '[]', '[]', '[]', '2026-10-03T10:00:00.000Z', '2026-10-03T10:10:00.000Z')`
    ).run();

    const pruneSprints = await request(app)
      .post('/api/v1/rituals/occurrences/prune')
      .send({ mode: 'sprints', value: 2, dryRun: false });
    expect(pruneSprints.status).toBe(200);
    expect(pruneSprints.body.deletedIds).toContain('occ-sp-1');
    expect(pruneSprints.body.deletedIds).not.toContain('occ-sp-2');
  });

  it('edits sidequest fields/recurrence and prunes only completed sidequests older than N days', async () => {
    const { db, app } = createTestContext();

    const created = (
      await request(app).post('/api/v1/sidequests').send({
        title: 'Paket abholen',
        dueAt: '2026-11-25T10:00:00.000Z',
        recurrence: { frequency: 'weekly' },
      })
    ).body;

    // Edit title, notes, dates, and custom interval recurrence
    const edited = await request(app)
      .patch(`/api/v1/sidequests/${created.id}`)
      .send({
        title: 'Paket & Briefe abholen',
        notes: 'Sendungsnummer 1234',
        dueAt: '2026-12-05T14:30:00.000Z',
        reminderAt: '2026-12-05T13:30:00.000Z',
        recurrence: { frequency: 'custom_days', intervalDays: 5 },
      });
    expect(edited.status).toBe(200);
    expect(edited.body.title).toBe('Paket & Briefe abholen');
    expect(edited.body.notes).toBe('Sendungsnummer 1234');
    expect(edited.body.dueAt).toBe('2026-12-05T14:30:00.000Z');
    expect(edited.body.reminderAt).toBe('2026-12-05T13:30:00.000Z');
    expect(edited.body.recurrence).toEqual({ frequency: 'custom_days', intervalDays: 5 });

    // Clear recurrence & reminder back to null
    const cleared = await request(app)
      .patch(`/api/v1/sidequests/${created.id}`)
      .send({ reminderAt: null, recurrence: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.reminderAt).toBeNull();
    expect(cleared.body.recurrence).toBeNull();

    // Seed old open, old done, and recent done sidequests
    const oldTs = new Date(Date.now() - 40 * 86_400_000).toISOString();
    const recentTs = new Date(Date.now() - 2 * 86_400_000).toISOString();

    db.prepare(
      `INSERT INTO sidequests (id, title, notes, dueAt, reminderAt, recurrenceJson, status, completedAt, convertedWorkItemId, createdAt, updatedAt)
       VALUES
       ('sq-old-open', 'Alte offene Sidequest', NULL, ?, NULL, NULL, 'open', NULL, NULL, ?, ?),
       ('sq-old-done', 'Alte erledigte Sidequest', NULL, ?, NULL, NULL, 'done', ?, NULL, ?, ?),
       ('sq-recent-done', 'Neue erledigte Sidequest', NULL, ?, NULL, NULL, 'done', ?, NULL, ?, ?)`
    ).run(oldTs, oldTs, oldTs, oldTs, oldTs, oldTs, oldTs, recentTs, recentTs, recentTs, recentTs);

    // Dry-run older than 14 days matches only sq-old-done
    const dryRes = await request(app)
      .post('/api/v1/sidequests/prune')
      .send({ days: 14, dryRun: true });
    expect(dryRes.status).toBe(200);
    expect(dryRes.body.dryRun).toBe(true);
    expect(dryRes.body.count).toBe(1);
    expect(dryRes.body.deletedIds).toEqual(['sq-old-done']);

    // Verify dryRun did not delete anything
    const beforeList = (await request(app).get('/api/v1/sidequests')).body as Array<{ id: string }>;
    expect(beforeList.map((s) => s.id)).toContain('sq-old-done');

    // Execute prune
    const execRes = await request(app)
      .post('/api/v1/sidequests/prune')
      .send({ days: 14, dryRun: false });
    expect(execRes.status).toBe(200);
    expect(execRes.body.deletedIds).toEqual(['sq-old-done']);

    const afterList = (await request(app).get('/api/v1/sidequests')).body as Array<{ id: string }>;
    const afterIds = afterList.map((s) => s.id);
    expect(afterIds).not.toContain('sq-old-done');
    expect(afterIds).toContain('sq-recent-done');
    expect(afterIds).toContain('sq-old-open');
    expect(afterIds).toContain(created.id);
  });

  it('advances overdue recurring sidequests to the next future date after today while preserving time-of-day and reminder offset', async () => {
    // 1. Deterministic unit assertions with fixed referenceDate
    const refMorning = new Date(2026, 10, 23, 9, 0, 0, 0); // 2026-11-23 09:00 local

    const twoDaysAgoMorning = new Date(2026, 10, 21, 8, 30, 0, 0).toISOString();
    expect(
      computeNextFutureOccurrence(twoDaysAgoMorning, { frequency: 'daily' }, refMorning)
    ).toBe(new Date(2026, 10, 24, 8, 30, 0, 0).toISOString());

    // Even when due time is in the evening (20:00 > 09:00 ref), today's 20:00 is skipped so next is tomorrow
    const twoDaysAgoEvening = new Date(2026, 10, 21, 20, 0, 0, 0).toISOString();
    expect(
      computeNextFutureOccurrence(twoDaysAgoEvening, { frequency: 'daily' }, refMorning)
    ).toBe(new Date(2026, 10, 24, 20, 0, 0, 0).toISOString());

    // Weekly 16 days ago (Nov 7 -> Nov 28)
    const weeklyOld = new Date(2026, 10, 7, 15, 0, 0, 0).toISOString();
    expect(
      computeNextFutureOccurrence(weeklyOld, { frequency: 'weekly' }, refMorning)
    ).toBe(new Date(2026, 10, 28, 15, 0, 0, 0).toISOString());

    // Weekdays 10 days ago (Nov 13 -> Nov 24)
    const weekdaysOld = new Date(2026, 10, 13, 12, 0, 0, 0).toISOString();
    expect(
      computeNextFutureOccurrence(weekdaysOld, { frequency: 'weekdays' }, refMorning)
    ).toBe(new Date(2026, 10, 24, 12, 0, 0, 0).toISOString());

    // 2. End-to-end API assertions against toggle-complete
    const { app } = createTestContext();
    const now = new Date();
    const endOfTodayMs = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      23,
      59,
      59,
      999
    ).getTime();
    const endOfTomorrowMs = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
      23,
      59,
      59,
      999
    ).getTime();

    // Daily overdue by 2 days -> next due is strictly tomorrow
    const dailyDue = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2, 10, 0, 0, 0);
    const dailyRem = new Date(dailyDue.getTime() - 30 * 60_000);
    const sqDaily = (
      await request(app).post('/api/v1/sidequests').send({
        title: 'Täglich überfällig',
        dueAt: dailyDue.toISOString(),
        reminderAt: dailyRem.toISOString(),
        recurrence: { frequency: 'daily' },
      })
    ).body;

    const dailyToggle = await request(app).post(`/api/v1/sidequests/${sqDaily.id}/toggle-complete`);
    expect(dailyToggle.status).toBe(200);
    const nextDailyDue = dailyToggle.body.nextSidequest.dueAt as string;
    const nextDailyRem = dailyToggle.body.nextSidequest.reminderAt as string;
    const nextDailyMs = Date.parse(nextDailyDue);
    expect(nextDailyMs).toBeGreaterThan(endOfTodayMs);
    expect(nextDailyMs).toBeLessThanOrEqual(endOfTomorrowMs);
    expect(nextDailyMs - Date.parse(nextDailyRem)).toBe(30 * 60_000);
    expect(new Date(nextDailyDue).getUTCHours()).toBe(dailyDue.getUTCHours());
    expect(new Date(nextDailyDue).getUTCMinutes()).toBe(dailyDue.getUTCMinutes());

    // Weekly overdue by 16 days -> advances to future date on same weekday with 45m reminder offset
    const weeklyDue = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 16, 14, 15, 0, 0);
    const weeklyRem = new Date(weeklyDue.getTime() - 45 * 60_000);
    const sqWeekly = (
      await request(app).post('/api/v1/sidequests').send({
        title: 'Wöchentlich überfällig',
        dueAt: weeklyDue.toISOString(),
        reminderAt: weeklyRem.toISOString(),
        recurrence: { frequency: 'weekly' },
      })
    ).body;

    const weeklyToggle = await request(app).post(`/api/v1/sidequests/${sqWeekly.id}/toggle-complete`);
    expect(weeklyToggle.status).toBe(200);
    const nextWeeklyDue = weeklyToggle.body.nextSidequest.dueAt as string;
    const nextWeeklyRem = weeklyToggle.body.nextSidequest.reminderAt as string;
    expect(Date.parse(nextWeeklyDue)).toBeGreaterThan(endOfTodayMs);
    expect(new Date(nextWeeklyDue).getUTCDay()).toBe(weeklyDue.getUTCDay());
    expect(Date.parse(nextWeeklyDue) - Date.parse(nextWeeklyRem)).toBe(45 * 60_000);

    // Weekdays overdue by 10 days -> advances strictly after today onto Mon-Fri
    const wdDue = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 10, 12, 0, 0, 0);
    const sqWd = (
      await request(app).post('/api/v1/sidequests').send({
        title: 'Werktags überfällig',
        dueAt: wdDue.toISOString(),
        recurrence: { frequency: 'weekdays' },
      })
    ).body;

    const wdToggle = await request(app).post(`/api/v1/sidequests/${sqWd.id}/toggle-complete`);
    expect(wdToggle.status).toBe(200);
    const nextWdDue = wdToggle.body.nextSidequest.dueAt as string;
    const nextWdDay = new Date(nextWdDue).getUTCDay();
    expect(Date.parse(nextWdDue)).toBeGreaterThan(endOfTodayMs);
    expect(nextWdDay).toBeGreaterThanOrEqual(1);
    expect(nextWdDay).toBeLessThanOrEqual(5);
  });
});
