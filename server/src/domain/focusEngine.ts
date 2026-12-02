import { randomUUID } from 'node:crypto';
import type {
  FocusInterval,
  FocusSessionDetail,
  TimeEntry,
  TimeEntryWithSprint,
} from '@solo-sprints/shared';
import type { DbInstance } from '../db/database.js';
import {
  mapFocusInterval,
  mapFocusSession,
  mapTimeEntry,
} from '../db/mappers.js';
import { DomainError } from './errors.js';

export function computeElapsedSeconds(intervals: FocusInterval[], now = new Date()): number {
  let totalMs = 0;
  for (const iv of intervals) {
    const start = Date.parse(iv.startedAt);
    const end = iv.endedAt ? Date.parse(iv.endedAt) : now.getTime();
    if (!Number.isNaN(start) && !Number.isNaN(end) && end > start) {
      totalMs += end - start;
    }
  }
  return Math.max(0, Math.round(totalMs / 1000));
}

export function getActiveFocusSession(
  db: DbInstance,
  now = new Date()
): FocusSessionDetail | null {
  const row = db
    .prepare("SELECT * FROM focus_sessions WHERE status IN ('running', 'paused') LIMIT 1")
    .get() as Record<string, unknown> | undefined;
  if (!row) return null;
  return buildFocusDetail(db, row, now);
}

export function getFocusSessionById(
  db: DbInstance,
  sessionId: string,
  now = new Date()
): FocusSessionDetail | null {
  const row = db
    .prepare('SELECT * FROM focus_sessions WHERE id = ?')
    .get(sessionId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return buildFocusDetail(db, row, now);
}

function buildFocusDetail(
  db: DbInstance,
  sessionRow: Record<string, unknown>,
  now = new Date()
): FocusSessionDetail {
  const session = mapFocusSession(sessionRow);
  const itemRow = db
    .prepare(
      `SELECT wi.title, wi.projectId, p.name as projectName, p.color as projectColor
       FROM work_items wi
       LEFT JOIN projects p ON p.id = wi.projectId
       WHERE wi.id = ?`
    )
    .get(session.workItemId) as
    | {
        title: string;
        projectId: string | null;
        projectName: string | null;
        projectColor: string | null;
      }
    | undefined;

  const intervalRows = db
    .prepare('SELECT * FROM focus_intervals WHERE sessionId = ? ORDER BY startedAt ASC')
    .all(session.id) as Array<Record<string, unknown>>;
  const intervals = intervalRows.map(mapFocusInterval);

  return {
    ...session,
    workItemTitle: itemRow?.title || 'Task',
    projectId: itemRow?.projectId ?? null,
    projectName: itemRow?.projectName ?? null,
    projectColor: itemRow?.projectColor ?? null,
    intervals,
    elapsedSeconds: computeElapsedSeconds(intervals, now),
  };
}

function resolveActiveSprintForItem(db: DbInstance, workItemId: string): string | null {
  const activeSprint = db
    .prepare(
      `SELECT s.id
       FROM sprints s
       JOIN sprint_memberships sm ON sm.sprintId = s.id
       WHERE s.status = 'active' AND sm.workItemId = ?
       LIMIT 1`
    )
    .get(workItemId) as { id: string } | undefined;
  return activeSprint?.id ?? null;
}

export function startFocusSession(
  db: DbInstance,
  params: {
    workItemId: string;
    budgetMinutes?: number | null;
    switchAction?: 'finish_previous' | 'discard_previous';
    now?: Date;
  }
): FocusSessionDetail {
  const now = params.now ?? new Date();
  const isoNow = now.toISOString();

  const item = db.prepare('SELECT id FROM work_items WHERE id = ?').get(params.workItemId);
  if (!item) {
    throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', 'Task not found.');
  }

  const tx = db.transaction(() => {
    const existing = getActiveFocusSession(db, now);
    if (existing) {
      if (existing.workItemId === params.workItemId) {
        return existing;
      }
      if (!params.switchAction) {
        throw new DomainError(
          409,
          'ACTIVE_SESSION_EXISTS',
          'Another focus session is currently active or paused.',
          { activeSession: existing }
        );
      }
      if (params.switchAction === 'finish_previous') {
        finishFocusSessionInTx(db, existing.id, {
          idempotencyKey: `switch-finish-${existing.id}`,
          now,
        });
      } else {
        discardFocusSessionInTx(db, existing.id, now);
      }
    }

    const sessionId = randomUUID();
    const sprintId = resolveActiveSprintForItem(db, params.workItemId);
    db.prepare(
      `INSERT INTO focus_sessions (
        id, workItemId, sprintId, status, budgetMinutes, startedAt, endedAt,
        finishIdempotencyKey, createdAt, updatedAt
      ) VALUES (?, ?, ?, 'running', ?, ?, NULL, NULL, ?, ?)`
    ).run(
      sessionId,
      params.workItemId,
      sprintId,
      params.budgetMinutes ?? null,
      isoNow,
      isoNow,
      isoNow
    );

    db.prepare(
      `INSERT INTO focus_intervals (id, sessionId, startedAt, endedAt)
       VALUES (?, ?, ?, NULL)`
    ).run(randomUUID(), sessionId, isoNow);

    return getFocusSessionById(db, sessionId, now)!;
  });

  return tx();
}

export function pauseFocusSession(
  db: DbInstance,
  sessionId: string,
  now = new Date()
): FocusSessionDetail {
  const isoNow = now.toISOString();
  const tx = db.transaction(() => {
    const sessionRow = db
      .prepare('SELECT * FROM focus_sessions WHERE id = ?')
      .get(sessionId) as Record<string, unknown> | undefined;
    if (!sessionRow) {
      throw new DomainError(404, 'FOCUS_SESSION_NOT_FOUND', 'Focus session not found.');
    }
    const session = mapFocusSession(sessionRow);
    if (session.status === 'paused') {
      return getFocusSessionById(db, sessionId, now)!;
    }
    if (session.status !== 'running') {
      throw new DomainError(409, 'INVALID_SESSION_STATE', 'Focus session is already ended.');
    }

    db.prepare(
      'UPDATE focus_intervals SET endedAt = ? WHERE sessionId = ? AND endedAt IS NULL'
    ).run(isoNow, sessionId);
    db.prepare("UPDATE focus_sessions SET status = 'paused', updatedAt = ? WHERE id = ?").run(
      isoNow,
      sessionId
    );
    return getFocusSessionById(db, sessionId, now)!;
  });
  return tx();
}

export function resumeFocusSession(
  db: DbInstance,
  sessionId: string,
  now = new Date()
): FocusSessionDetail {
  const isoNow = now.toISOString();
  const tx = db.transaction(() => {
    const sessionRow = db
      .prepare('SELECT * FROM focus_sessions WHERE id = ?')
      .get(sessionId) as Record<string, unknown> | undefined;
    if (!sessionRow) {
      throw new DomainError(404, 'FOCUS_SESSION_NOT_FOUND', 'Focus session not found.');
    }
    const session = mapFocusSession(sessionRow);
    if (session.status === 'running') {
      return getFocusSessionById(db, sessionId, now)!;
    }
    if (session.status !== 'paused') {
      throw new DomainError(409, 'INVALID_SESSION_STATE', 'Focus session cannot be resumed.');
    }

    db.prepare(
      'INSERT INTO focus_intervals (id, sessionId, startedAt, endedAt) VALUES (?, ?, ?, NULL)'
    ).run(randomUUID(), sessionId, isoNow);
    db.prepare("UPDATE focus_sessions SET status = 'running', updatedAt = ? WHERE id = ?").run(
      isoNow,
      sessionId
    );
    return getFocusSessionById(db, sessionId, now)!;
  });
  return tx();
}

export function finishFocusSessionInTx(
  db: DbInstance,
  sessionId: string,
  params?: {
    idempotencyKey?: string;
    note?: string | null;
    now?: Date;
  }
): { session: FocusSessionDetail; timeEntry: TimeEntry; idempotentReplay: boolean } {
  const now = params?.now ?? new Date();
  const isoNow = now.toISOString();

  const sessionRow = db
    .prepare('SELECT * FROM focus_sessions WHERE id = ?')
    .get(sessionId) as Record<string, unknown> | undefined;
  if (!sessionRow) {
    throw new DomainError(404, 'FOCUS_SESSION_NOT_FOUND', 'Focus session not found.');
  }
  const session = mapFocusSession(sessionRow);

  // Idempotent replay if already completed
  if (session.status === 'completed') {
    const existingEntryRow = db
      .prepare('SELECT * FROM time_entries WHERE focusSessionId = ?')
      .get(sessionId) as Record<string, unknown> | undefined;
    if (!existingEntryRow) {
      throw new DomainError(500, 'MISSING_TIME_ENTRY', 'Completed session has no time entry.');
    }
    return {
      session: getFocusSessionById(db, sessionId, now)!,
      timeEntry: mapTimeEntry(existingEntryRow),
      idempotentReplay: true,
    };
  }

  if (session.status === 'discarded') {
    throw new DomainError(409, 'SESSION_DISCARDED', 'Focus session was already discarded.');
  }

  // Close open interval if running
  db.prepare(
    'UPDATE focus_intervals SET endedAt = ? WHERE sessionId = ? AND endedAt IS NULL'
  ).run(isoNow, sessionId);

  const intervalRows = db
    .prepare('SELECT * FROM focus_intervals WHERE sessionId = ? ORDER BY startedAt ASC')
    .all(sessionId) as Array<Record<string, unknown>>;
  const intervals = intervalRows.map(mapFocusInterval);
  const durationSeconds = computeElapsedSeconds(intervals, now);

  const key = params?.idempotencyKey || `finish-${sessionId}`;
  db.prepare(
    `UPDATE focus_sessions
     SET status = 'completed', endedAt = ?, finishIdempotencyKey = ?, updatedAt = ?
     WHERE id = ?`
  ).run(isoNow, key, isoNow, sessionId);

  const entryId = randomUUID();
  db.prepare(
    `INSERT INTO time_entries (
      id, workItemId, sprintId, focusSessionId, durationSeconds, source, note, loggedAt, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, 'focus', ?, ?, ?, ?)`
  ).run(
    entryId,
    session.workItemId,
    session.sprintId,
    sessionId,
    durationSeconds,
    params?.note ?? null,
    isoNow,
    isoNow,
    isoNow
  );

  const entryRow = db
    .prepare('SELECT * FROM time_entries WHERE id = ?')
    .get(entryId) as Record<string, unknown>;

  return {
    session: getFocusSessionById(db, sessionId, now)!,
    timeEntry: mapTimeEntry(entryRow),
    idempotentReplay: false,
  };
}

export function finishFocusSession(
  db: DbInstance,
  sessionId: string,
  params?: {
    idempotencyKey?: string;
    note?: string | null;
    now?: Date;
  }
): { session: FocusSessionDetail; timeEntry: TimeEntry; idempotentReplay: boolean } {
  const tx = db.transaction(() => finishFocusSessionInTx(db, sessionId, params));
  return tx();
}

export function discardFocusSessionInTx(
  db: DbInstance,
  sessionId: string,
  now = new Date()
): FocusSessionDetail {
  const isoNow = now.toISOString();
  const row = db
    .prepare('SELECT * FROM focus_sessions WHERE id = ?')
    .get(sessionId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new DomainError(404, 'FOCUS_SESSION_NOT_FOUND', 'Focus session not found.');
  }
  const session = mapFocusSession(row);
  if (session.status === 'completed') {
    throw new DomainError(409, 'SESSION_COMPLETED', 'Completed sessions cannot be discarded.');
  }
  db.prepare(
    'UPDATE focus_intervals SET endedAt = ? WHERE sessionId = ? AND endedAt IS NULL'
  ).run(isoNow, sessionId);
  db.prepare(
    "UPDATE focus_sessions SET status = 'discarded', endedAt = ?, updatedAt = ? WHERE id = ?"
  ).run(isoNow, isoNow, sessionId);

  return getFocusSessionById(db, sessionId, now)!;
}

export function discardFocusSession(
  db: DbInstance,
  sessionId: string,
  now = new Date()
): FocusSessionDetail {
  const tx = db.transaction(() => discardFocusSessionInTx(db, sessionId, now));
  return tx();
}

export function createManualTimeEntry(
  db: DbInstance,
  params: {
    workItemId: string;
    durationSeconds: number;
    sprintId?: string | null;
    note?: string | null;
    loggedAt?: string | null;
  }
): TimeEntry {
  if (params.durationSeconds < 0) {
    throw new DomainError(400, 'INVALID_DURATION', 'Duration must be zero or positive.');
  }
  const item = db.prepare('SELECT id FROM work_items WHERE id = ?').get(params.workItemId);
  if (!item) {
    throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', 'Task not found.');
  }

  const sprintId =
    params.sprintId !== undefined
      ? params.sprintId
      : resolveActiveSprintForItem(db, params.workItemId);
  const now = new Date().toISOString();
  const id = randomUUID();
  db.prepare(
    `INSERT INTO time_entries (
      id, workItemId, sprintId, focusSessionId, durationSeconds, source, note, loggedAt, createdAt, updatedAt
    ) VALUES (?, ?, ?, NULL, ?, 'manual', ?, ?, ?, ?)`
  ).run(
    id,
    params.workItemId,
    sprintId,
    Math.round(params.durationSeconds),
    params.note ?? null,
    params.loggedAt || now,
    now,
    now
  );

  return mapTimeEntry(
    db.prepare('SELECT * FROM time_entries WHERE id = ?').get(id) as Record<string, unknown>
  );
}

export function updateTimeEntry(
  db: DbInstance,
  entryId: string,
  patch: { durationSeconds?: number; note?: string | null; sprintId?: string | null; loggedAt?: string }
): TimeEntry {
  const existing = db
    .prepare('SELECT * FROM time_entries WHERE id = ?')
    .get(entryId) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new DomainError(404, 'TIME_ENTRY_NOT_FOUND', 'Time entry not found.');
  }
  if (patch.durationSeconds !== undefined && patch.durationSeconds < 0) {
    throw new DomainError(400, 'INVALID_DURATION', 'Duration must be zero or positive.');
  }

  const now = new Date().toISOString();
  const durationSeconds =
    patch.durationSeconds !== undefined
      ? Math.round(patch.durationSeconds)
      : Number(existing.durationSeconds);
  const note = patch.note !== undefined ? patch.note : (existing.note as string | null);
  const sprintId =
    patch.sprintId !== undefined ? patch.sprintId : (existing.sprintId as string | null);
  const loggedAt = patch.loggedAt !== undefined ? patch.loggedAt : String(existing.loggedAt);

  db.prepare(
    `UPDATE time_entries
     SET durationSeconds = ?, note = ?, sprintId = ?, loggedAt = ?, updatedAt = ?
     WHERE id = ?`
  ).run(durationSeconds, note, sprintId, loggedAt, now, entryId);

  return mapTimeEntry(
    db.prepare('SELECT * FROM time_entries WHERE id = ?').get(entryId) as Record<string, unknown>
  );
}

export function deleteTimeEntry(db: DbInstance, entryId: string): void {
  const res = db.prepare('DELETE FROM time_entries WHERE id = ?').run(entryId);
  if (res.changes === 0) {
    throw new DomainError(404, 'TIME_ENTRY_NOT_FOUND', 'Time entry not found.');
  }
}

export function getTimeEntriesForWorkItem(
  db: DbInstance,
  workItemId: string
): TimeEntryWithSprint[] {
  const rows = db
    .prepare(
      `SELECT te.*, s.name as sprintName
       FROM time_entries te
       LEFT JOIN sprints s ON s.id = te.sprintId
       WHERE te.workItemId = ?
       ORDER BY te.loggedAt DESC`
    )
    .all(workItemId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    ...mapTimeEntry(r),
    sprintName: r.sprintName != null ? String(r.sprintName) : null,
  }));
}
