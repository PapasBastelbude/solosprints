import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  finishFocusSession,
  getActiveFocusSession,
  getTimeEntriesForWorkItem,
  pauseFocusSession,
  resumeFocusSession,
  startFocusSession,
} from '../src/domain/focusEngine.js';
import { completeSprint } from '../src/domain/sprintEngine.js';
import { createTestContext } from './testHelpers.js';

describe('Focus Stopwatch & Time Attribution', () => {
  it('executes exact 20m work + 5m pause + 10m work = 30m, double-finish produces 1 entry, and carryover preserves sprint attribution', async () => {
    const { db, app } = createTestContext();

    // Create Sprint 1 + Task
    const sprint1 = (
      await request(app)
        .post('/api/v1/sprints')
        .send({
          name: 'Focus Sprint 1',
          startDate: '2026-11-01T00:00:00.000Z',
          endDate: '2026-11-07T23:59:59.000Z',
          budgetMinutes: 360,
          bufferMinutes: 60,
          startImmediately: true,
        })
    ).body;

    const task = (
      await request(app).post('/api/v1/work-items').send({ title: 'Testdruck fokussieren' })
    ).body;

    await request(app)
      .post(`/api/v1/sprints/${sprint1.id}/items`)
      .send({ workItemId: task.id });

    // T0 = 18:00:00 -> Start
    const t0 = new Date('2026-11-05T18:00:00.000Z');
    const sStart = startFocusSession(db, { workItemId: task.id, budgetMinutes: 25, now: t0 });
    expect(sStart.status).toBe('running');
    expect(sStart.sprintId).toBe(sprint1.id);

    // T1 = +20m -> Pause
    const t1 = new Date('2026-11-05T18:20:00.000Z');
    const sPaused = pauseFocusSession(db, sStart.id, t1);
    expect(sPaused.status).toBe('paused');
    expect(sPaused.elapsedSeconds).toBe(20 * 60);

    // Re-open active session during pause -> still returns same session
    const reopened = getActiveFocusSession(db, new Date('2026-11-05T18:23:00.000Z'));
    expect(reopened?.id).toBe(sStart.id);
    expect(reopened?.elapsedSeconds).toBe(20 * 60);

    // T2 = +5m pause -> Resume
    const t2 = new Date('2026-11-05T18:25:00.000Z');
    const sResumed = resumeFocusSession(db, sStart.id, t2);
    expect(sResumed.status).toBe('running');

    // T3 = +10m work -> Finish TWICE
    const t3 = new Date('2026-11-05T18:35:00.000Z');
    const finish1 = finishFocusSession(db, sStart.id, { idempotencyKey: 'fin-1', now: t3 });
    const finish2 = finishFocusSession(db, sStart.id, { idempotencyKey: 'fin-1', now: t3 });

    expect(finish1.idempotentReplay).toBe(false);
    expect(finish2.idempotentReplay).toBe(true);
    expect(finish1.timeEntry.id).toBe(finish2.timeEntry.id);
    expect(finish1.timeEntry.durationSeconds).toBe(30 * 60); // Exactly 1800s (30 minutes)
    expect(finish1.timeEntry.sprintId).toBe(sprint1.id);

    // Verify DB has exactly ONE time entry on task
    const entries = getTimeEntriesForWorkItem(db, task.id);
    expect(entries).toHaveLength(1);
    expect(entries[0].durationSeconds).toBe(1800);

    // Carry task over into Sprint 2 -> 30 minutes stay attributed to Sprint 1!
    const trans = completeSprint(
      db,
      sprint1.id,
      {
        idempotencyKey: 'trans-1',
        carryoverDecisions: [{ workItemId: task.id, action: 'carry_over' }],
        nextSprint: { mode: 'create', name: 'Focus Sprint 2', budgetMinutes: 360, bufferMinutes: 60 },
      },
      new Date('2026-11-08T10:00:00.000Z')
    );

    const entriesAfter = getTimeEntriesForWorkItem(db, task.id);
    expect(entriesAfter).toHaveLength(1);
    expect(entriesAfter[0].sprintId).toBe(sprint1.id);
    expect(trans.report.totalLoggedSeconds).toBe(1800);
  });

  it('enforces max one active session and requires explicit switchAction when changing tasks', async () => {
    const { db, app } = createTestContext();
    const taskA = (await request(app).post('/api/v1/work-items').send({ title: 'Task A' })).body;
    const taskB = (await request(app).post('/api/v1/work-items').send({ title: 'Task B' })).body;

    startFocusSession(db, {
      workItemId: taskA.id,
      now: new Date('2026-11-05T10:00:00.000Z'),
    });

    // Attempting to start Task B without switchAction returns 409
    const switchBlocked = await request(app)
      .post('/api/v1/focus/start')
      .send({ workItemId: taskB.id });
    expect(switchBlocked.status).toBe(409);
    expect(switchBlocked.body.error).toBe('ACTIVE_SESSION_EXISTS');

    // Explicit switchAction finishes previous and starts Task B
    const switched = await request(app)
      .post('/api/v1/focus/start')
      .send({ workItemId: taskB.id, switchAction: 'finish_previous' });
    expect(switched.status).toBe(201);
    expect(switched.body.workItemId).toBe(taskB.id);
    expect(getTimeEntriesForWorkItem(db, taskA.id)).toHaveLength(1);
  });
});
