import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { DbInstance } from '../db/database.js';
import { mapSidequest, mapWorkItem } from '../db/mappers.js';
import { DomainError } from '../domain/errors.js';
import { scheduleGoogleCalendarAutoSync } from '../domain/googleCalendarSync.js';
import { computeNextFutureOccurrence } from '../domain/recurrence.js';

const RecurrenceSchema = z
  .object({
    frequency: z.enum([
      'none',
      'daily',
      'weekdays',
      'weekly',
      'biweekly',
      'monthly',
      'custom_days',
    ]),
    intervalDays: z.number().int().positive().nullable().optional(),
  })
  .nullable()
  .optional();

export function createSidequestsRouter(db: DbInstance, config?: AppConfig): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    let sql = 'SELECT * FROM sidequests';
    const params: unknown[] = [];
    if (status === 'open' || status === 'done') {
      sql += ' WHERE status = ?';
      params.push(status);
    }
    sql += " ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, COALESCE(dueAt, '9999') ASC, createdAt DESC";
    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    res.json(rows.map(mapSidequest));
  });

  router.post('/', (req, res) => {
    const body = z
      .object({
        title: z.string().trim().min(1),
        notes: z.string().nullable().optional(),
        dueAt: z.string().nullable().optional(),
        reminderAt: z.string().nullable().optional(),
        recurrence: RecurrenceSchema,
      })
      .parse(req.body);

    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO sidequests (
        id, title, notes, dueAt, reminderAt, recurrenceJson, status, completedAt, convertedWorkItemId, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, 'open', NULL, NULL, ?, ?)`
    ).run(
      id,
      body.title,
      body.notes ?? null,
      body.dueAt ?? null,
      body.reminderAt ?? null,
      body.recurrence ? JSON.stringify(body.recurrence) : null,
      now,
      now
    );

    scheduleGoogleCalendarAutoSync(db, config);

    res.status(201).json(
      mapSidequest(db.prepare('SELECT * FROM sidequests WHERE id = ?').get(id) as Record<string, unknown>)
    );
  });

  // Bulk prune completed sidequests older than X days (open sidequests are never touched)
  router.post('/prune', (req, res) => {
    const body = z
      .object({
        days: z.number().int().min(0),
        dryRun: z.boolean().optional(),
      })
      .parse(req.body);

    const doneRows = db
      .prepare(
        `SELECT id, completedAt, dueAt, updatedAt, createdAt
         FROM sidequests
         WHERE status = 'done'
         ORDER BY COALESCE(completedAt, dueAt, updatedAt, createdAt) DESC`
      )
      .all() as Array<{
      id: string;
      completedAt: string | null;
      dueAt: string | null;
      updatedAt: string;
      createdAt: string;
    }>;

    const cutoffMs = Date.now() - body.days * 86_400_000;
    const deletedIds = doneRows
      .filter((row) => {
        const ts = Date.parse(row.completedAt || row.dueAt || row.updatedAt || row.createdAt);
        return !Number.isNaN(ts) && ts < cutoffMs;
      })
      .map((r) => r.id);

    if (!body.dryRun && deletedIds.length > 0) {
      const tx = db.transaction(() => {
        const stmt = db.prepare("DELETE FROM sidequests WHERE id = ? AND status = 'done'");
        for (const id of deletedIds) stmt.run(id);
      });
      tx();
      scheduleGoogleCalendarAutoSync(db, config);
    }

    res.json({
      dryRun: Boolean(body.dryRun),
      count: deletedIds.length,
      deletedIds,
    });
  });

  router.patch('/:id', (req, res) => {
    const existing = db
      .prepare('SELECT * FROM sidequests WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) throw new DomainError(404, 'SIDEQUEST_NOT_FOUND', 'Sidequest not found.');

    const body = z
      .object({
        title: z.string().trim().min(1).optional(),
        notes: z.string().nullable().optional(),
        dueAt: z.string().nullable().optional(),
        reminderAt: z.string().nullable().optional(),
        recurrence: RecurrenceSchema,
      })
      .parse(req.body);

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE sidequests
       SET title = ?, notes = ?, dueAt = ?, reminderAt = ?, recurrenceJson = ?, updatedAt = ?
       WHERE id = ?`
    ).run(
      body.title ?? existing.title,
      body.notes !== undefined ? body.notes : existing.notes,
      body.dueAt !== undefined ? body.dueAt : existing.dueAt,
      body.reminderAt !== undefined ? body.reminderAt : existing.reminderAt,
      body.recurrence !== undefined
        ? body.recurrence
          ? JSON.stringify(body.recurrence)
          : null
        : existing.recurrenceJson,
      now,
      req.params.id
    );

    scheduleGoogleCalendarAutoSync(db, config);

    res.json(
      mapSidequest(
        db.prepare('SELECT * FROM sidequests WHERE id = ?').get(req.params.id) as Record<
          string,
          unknown
        >
      )
    );
  });

  router.post('/:id/toggle-complete', (req, res) => {
    const existingRow = db
      .prepare('SELECT * FROM sidequests WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existingRow) throw new DomainError(404, 'SIDEQUEST_NOT_FOUND', 'Sidequest not found.');
    const sq = mapSidequest(existingRow);

    const nowDate = new Date();
    const now = nowDate.toISOString();
    let nextSidequest = null as ReturnType<typeof mapSidequest> | null;

    const tx = db.transaction(() => {
      if (sq.status === 'open') {
        db.prepare(
          "UPDATE sidequests SET status = 'done', completedAt = ?, updatedAt = ? WHERE id = ?"
        ).run(now, now, sq.id);

        if (sq.recurrence && sq.recurrence.frequency !== 'none') {
          const anchorDue = sq.dueAt || now;
          const nextDue = computeNextFutureOccurrence(anchorDue, sq.recurrence, nowDate);
          let nextReminder: string | null = null;
          if (sq.reminderAt && sq.dueAt && nextDue) {
            const offsetMs = Date.parse(sq.reminderAt) - Date.parse(sq.dueAt);
            if (!Number.isNaN(offsetMs)) {
              nextReminder = new Date(Date.parse(nextDue) + offsetMs).toISOString();
            } else {
              nextReminder = computeNextFutureOccurrence(sq.reminderAt, sq.recurrence, nowDate);
            }
          } else if (sq.reminderAt) {
            nextReminder = computeNextFutureOccurrence(sq.reminderAt, sq.recurrence, nowDate);
          }
          if (nextDue) {
            const nextId = randomUUID();
            db.prepare(
              `INSERT INTO sidequests (
                id, title, notes, dueAt, reminderAt, recurrenceJson, status, completedAt, convertedWorkItemId, createdAt, updatedAt
              ) VALUES (?, ?, ?, ?, ?, ?, 'open', NULL, NULL, ?, ?)`
            ).run(
              nextId,
              sq.title,
              sq.notes,
              nextDue,
              nextReminder,
              JSON.stringify(sq.recurrence),
              now,
              now
            );
            nextSidequest = mapSidequest(
              db.prepare('SELECT * FROM sidequests WHERE id = ?').get(nextId) as Record<
                string,
                unknown
              >
            );
          }
        }
      } else {
        db.prepare(
          "UPDATE sidequests SET status = 'open', completedAt = NULL, updatedAt = ? WHERE id = ?"
        ).run(now, sq.id);
      }
    });
    tx();

    const updated = mapSidequest(
      db.prepare('SELECT * FROM sidequests WHERE id = ?').get(sq.id) as Record<string, unknown>
    );
    scheduleGoogleCalendarAutoSync(db, config);
    res.json({ sidequest: updated, nextSidequest });
  });

  router.post('/:id/convert-to-task', (req, res) => {
    const existingRow = db
      .prepare('SELECT * FROM sidequests WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existingRow) throw new DomainError(404, 'SIDEQUEST_NOT_FOUND', 'Sidequest not found.');
    const sq = mapSidequest(existingRow);

    if (sq.convertedWorkItemId) {
      const existingTask = db
        .prepare('SELECT * FROM work_items WHERE id = ?')
        .get(sq.convertedWorkItemId) as Record<string, unknown> | undefined;
      if (existingTask) {
        res.json({ sidequest: sq, workItem: mapWorkItem(existingTask) });
        return;
      }
    }

    const body = z
      .object({
        projectId: z.string().nullable().optional(),
      })
      .parse(req.body || {});

    const col =
      (db
        .prepare("SELECT id FROM workflow_columns WHERE category = 'open' ORDER BY sortOrder ASC LIMIT 1")
        .get() as { id: string } | undefined) ||
      (db.prepare('SELECT id FROM workflow_columns ORDER BY sortOrder ASC LIMIT 1').get() as {
        id: string;
      });

    const now = new Date().toISOString();
    const workItemId = randomUUID();
    const minBacklog = (
      db.prepare('SELECT COALESCE(MIN(backlogOrder), 0) as m FROM work_items').get() as { m: number }
    ).m;

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO work_items (
          id, title, description, projectId, columnId, dueDate,
          needsRefinement, pinnedForToday, backlogOrder, columnOrder, archived, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, 0, 0, ?, ?)`
      ).run(
        workItemId,
        sq.title,
        sq.notes,
        body.projectId ?? null,
        col.id,
        sq.dueAt,
        minBacklog - 1,
        now,
        now
      );

      db.prepare(
        "UPDATE sidequests SET status = 'done', completedAt = COALESCE(completedAt, ?), convertedWorkItemId = ?, updatedAt = ? WHERE id = ?"
      ).run(now, workItemId, now, sq.id);
    });
    tx();

    const updatedSq = mapSidequest(
      db.prepare('SELECT * FROM sidequests WHERE id = ?').get(sq.id) as Record<string, unknown>
    );
    const workItem = mapWorkItem(
      db.prepare('SELECT * FROM work_items WHERE id = ?').get(workItemId) as Record<
        string,
        unknown
      >
    );
    scheduleGoogleCalendarAutoSync(db, config);
    res.status(201).json({ sidequest: updatedSq, workItem });
  });

  router.delete('/:id', (req, res) => {
    const del = db.prepare('DELETE FROM sidequests WHERE id = ?').run(req.params.id);
    if (del.changes === 0) throw new DomainError(404, 'SIDEQUEST_NOT_FOUND', 'Sidequest not found.');
    scheduleGoogleCalendarAutoSync(db, config);
    res.json({ ok: true });
  });

  return router;
}
