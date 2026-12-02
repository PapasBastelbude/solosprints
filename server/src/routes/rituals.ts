import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { DbInstance } from '../db/database.js';
import {
  getRawSettings,
  mapRitualOccurrence,
  mapRitualTemplate,
  mapWorkItem,
} from '../db/mappers.js';
import { DomainError } from '../domain/errors.js';
import { suggestTaskRefinement } from '../domain/geminiPlanner.js';
import { scheduleGoogleCalendarAutoSync } from '../domain/googleCalendarSync.js';
import { computeNextOccurrence } from '../domain/recurrence.js';
import { asyncHandler } from '../middleware/errorHandler.js';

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

const QuestionSchema = z.object({
  id: z.string().min(1),
  fieldType: z
    .enum(['text', 'create_sprint_ticket', 'create_backlog_ticket', 'create_sidequest'])
    .optional(),
  promptDe: z.string().min(1),
  promptEn: z.string().min(1),
  placeholderDe: z.string().optional(),
  placeholderEn: z.string().optional(),
});

export function createRitualsRouter(db: DbInstance, config: AppConfig): Router {
  const router = Router();

  router.get('/templates', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM ritual_templates ORDER BY isDefault DESC, type ASC, name ASC')
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map(mapRitualTemplate));
  });

  router.post('/templates', (req, res) => {
    const body = z
      .object({
        type: z.enum(['planning', 'daily', 'refinement', 'review', 'retrospective']),
        name: z.string().trim().min(1),
        defaultDurationMinutes: z.number().int().positive(),
        recurrence: RecurrenceSchema,
        questions: z.array(QuestionSchema),
      })
      .parse(req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO ritual_templates (id, type, name, defaultDurationMinutes, recurrenceJson, questionsJson, isDefault, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      id,
      body.type,
      body.name,
      body.defaultDurationMinutes,
      body.recurrence ? JSON.stringify(body.recurrence) : null,
      JSON.stringify(body.questions),
      now,
      now
    );
    res.status(201).json(
      mapRitualTemplate(
        db.prepare('SELECT * FROM ritual_templates WHERE id = ?').get(id) as Record<
          string,
          unknown
        >
      )
    );
  });

  router.post('/templates/:id/duplicate', (req, res) => {
    const sourceRow = db
      .prepare('SELECT * FROM ritual_templates WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!sourceRow) throw new DomainError(404, 'TEMPLATE_NOT_FOUND', 'Ritual template not found.');
    const source = mapRitualTemplate(sourceRow);
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO ritual_templates (id, type, name, defaultDurationMinutes, recurrenceJson, questionsJson, isDefault, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      id,
      source.type,
      `${source.name} (Kopie)`,
      source.defaultDurationMinutes,
      source.recurrence ? JSON.stringify(source.recurrence) : null,
      JSON.stringify(source.questions),
      now,
      now
    );
    res.status(201).json(
      mapRitualTemplate(
        db.prepare('SELECT * FROM ritual_templates WHERE id = ?').get(id) as Record<
          string,
          unknown
        >
      )
    );
  });

  router.patch('/templates/:id', (req, res) => {
    const existing = db
      .prepare('SELECT * FROM ritual_templates WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) throw new DomainError(404, 'TEMPLATE_NOT_FOUND', 'Ritual template not found.');

    const body = z
      .object({
        name: z.string().trim().min(1).optional(),
        defaultDurationMinutes: z.number().int().positive().optional(),
        recurrence: RecurrenceSchema,
        questions: z.array(QuestionSchema).optional(),
      })
      .parse(req.body);

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE ritual_templates
       SET name = ?, defaultDurationMinutes = ?, recurrenceJson = ?, questionsJson = ?, updatedAt = ?
       WHERE id = ?`
    ).run(
      body.name ?? existing.name,
      body.defaultDurationMinutes ?? existing.defaultDurationMinutes,
      body.recurrence !== undefined
        ? body.recurrence
          ? JSON.stringify(body.recurrence)
          : null
        : existing.recurrenceJson,
      body.questions !== undefined ? JSON.stringify(body.questions) : existing.questionsJson,
      now,
      req.params.id
    );
    res.json(
      mapRitualTemplate(
        db.prepare('SELECT * FROM ritual_templates WHERE id = ?').get(req.params.id) as Record<
          string,
          unknown
        >
      )
    );
  });

  router.delete('/templates/:id', (req, res) => {
    const del = db.prepare('DELETE FROM ritual_templates WHERE id = ?').run(req.params.id);
    if (del.changes === 0) throw new DomainError(404, 'TEMPLATE_NOT_FOUND', 'Ritual template not found.');
    res.json({ ok: true });
  });

  // Occurrences
  router.get('/occurrences', (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    let sql = 'SELECT * FROM ritual_occurrences';
    const params: unknown[] = [];
    if (status) {
      sql += ' WHERE status = ?';
      params.push(status);
    }
    sql += ' ORDER BY scheduledAt DESC';
    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    res.json(rows.map(mapRitualOccurrence));
  });

  router.post('/occurrences', (req, res) => {
    const body = z
      .object({
        templateId: z.string().nullable().optional(),
        type: z.enum(['planning', 'daily', 'refinement', 'review', 'retrospective']).optional(),
        title: z.string().trim().min(1).optional(),
        sprintId: z.string().nullable().optional(),
        scheduledAt: z.string().optional(),
        durationMinutes: z.number().int().positive().optional(),
        recurrence: RecurrenceSchema,
        startImmediately: z.boolean().optional(),
      })
      .parse(req.body);

    let tpl = null;
    if (body.templateId) {
      const tplRow = db
        .prepare('SELECT * FROM ritual_templates WHERE id = ?')
        .get(body.templateId) as Record<string, unknown> | undefined;
      if (!tplRow) throw new DomainError(404, 'TEMPLATE_NOT_FOUND', 'Ritual template not found.');
      tpl = mapRitualTemplate(tplRow);
    }

    const type = body.type || tpl?.type;
    if (!type) {
      throw new DomainError(400, 'MISSING_RITUAL_TYPE', 'Either templateId or type is required.');
    }

    const activeSprint = db
      .prepare("SELECT id FROM sprints WHERE status = 'active' LIMIT 1")
      .get() as { id: string } | undefined;

    const id = randomUUID();
    const now = new Date().toISOString();
    const title = body.title || tpl?.name || type;
    const durationMinutes = body.durationMinutes ?? tpl?.defaultDurationMinutes ?? 15;
    const recurrence = body.recurrence !== undefined ? body.recurrence : tpl?.recurrence ?? null;
    const questions = tpl?.questions ?? [];

    db.prepare(
      `INSERT INTO ritual_occurrences (
        id, templateId, type, title, sprintId, scheduledAt, durationMinutes, recurrenceJson,
        status, startedAt, completedAt, questionsSnapshotJson, answersSnapshotJson, linkedWorkItemIdsJson,
        notes, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, NULL, ?, '[]', '[]', NULL, ?, ?)`
    ).run(
      id,
      tpl?.id ?? null,
      type,
      title,
      body.sprintId !== undefined ? body.sprintId : activeSprint?.id ?? null,
      body.scheduledAt || now,
      durationMinutes,
      recurrence ? JSON.stringify(recurrence) : null,
      body.startImmediately ? now : null,
      JSON.stringify(questions),
      now,
      now
    );

    scheduleGoogleCalendarAutoSync(db, config);

    res.status(201).json(
      mapRitualOccurrence(
        db.prepare('SELECT * FROM ritual_occurrences WHERE id = ?').get(id) as Record<
          string,
          unknown
        >
      )
    );
  });

  router.patch('/occurrences/:id', (req, res) => {
    const existing = db
      .prepare('SELECT * FROM ritual_occurrences WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) throw new DomainError(404, 'OCCURRENCE_NOT_FOUND', 'Ritual occurrence not found.');

    const body = z
      .object({
        title: z.string().trim().min(1).optional(),
        scheduledAt: z.string().optional(),
        durationMinutes: z.number().int().positive().optional(),
        recurrence: RecurrenceSchema,
        status: z.enum(['scheduled', 'skipped']).optional(),
        notes: z.string().nullable().optional(),
      })
      .parse(req.body);

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE ritual_occurrences
       SET title = ?, scheduledAt = ?, durationMinutes = ?, recurrenceJson = ?, status = ?, notes = ?, updatedAt = ?
       WHERE id = ?`
    ).run(
      body.title ?? existing.title,
      body.scheduledAt ?? existing.scheduledAt,
      body.durationMinutes ?? existing.durationMinutes,
      body.recurrence !== undefined
        ? body.recurrence
          ? JSON.stringify(body.recurrence)
          : null
        : existing.recurrenceJson,
      body.status ?? existing.status,
      body.notes !== undefined ? body.notes : existing.notes,
      now,
      req.params.id
    );

    scheduleGoogleCalendarAutoSync(db, config);

    res.json(
      mapRitualOccurrence(
        db.prepare('SELECT * FROM ritual_occurrences WHERE id = ?').get(req.params.id) as Record<
          string,
          unknown
        >
      )
    );
  });

  router.post('/occurrences/:id/complete', (req, res) => {
    const occRow = db
      .prepare('SELECT * FROM ritual_occurrences WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!occRow) throw new DomainError(404, 'OCCURRENCE_NOT_FOUND', 'Ritual occurrence not found.');
    const occ = mapRitualOccurrence(occRow);

    const body = z
      .object({
        answers: z.array(
          z.object({
            questionId: z.string(),
            promptSnapshot: z.string(),
            answer: z.string(),
          })
        ),
        notes: z.string().nullable().optional(),
        linkedWorkItemIds: z.array(z.string()).optional(),
        createNextRecurrence: z.boolean().optional(),
      })
      .parse(req.body);

    const now = new Date().toISOString();
    let nextOccurrence = null as ReturnType<typeof mapRitualOccurrence> | null;

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE ritual_occurrences
         SET status = 'completed', startedAt = COALESCE(startedAt, ?), completedAt = ?,
             answersSnapshotJson = ?, linkedWorkItemIdsJson = ?, notes = ?, updatedAt = ?
         WHERE id = ?`
      ).run(
        now,
        now,
        JSON.stringify(body.answers),
        JSON.stringify(body.linkedWorkItemIds || occ.linkedWorkItemIds),
        body.notes !== undefined ? body.notes : occ.notes,
        now,
        occ.id
      );

      if (body.createNextRecurrence !== false && occ.recurrence && occ.recurrence.frequency !== 'none') {
        const nextIso = computeNextOccurrence(occ.scheduledAt, occ.recurrence);
        if (nextIso) {
          const nextId = randomUUID();
          // Fetch fresh questions from template if still exists
          let nextQuestions = occ.questionsSnapshot;
          if (occ.templateId) {
            const tplRow = db
              .prepare('SELECT * FROM ritual_templates WHERE id = ?')
              .get(occ.templateId) as Record<string, unknown> | undefined;
            if (tplRow) {
              nextQuestions = mapRitualTemplate(tplRow).questions;
            }
          }
          db.prepare(
            `INSERT INTO ritual_occurrences (
              id, templateId, type, title, sprintId, scheduledAt, durationMinutes, recurrenceJson,
              status, questionsSnapshotJson, answersSnapshotJson, linkedWorkItemIdsJson, createdAt, updatedAt
            ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 'scheduled', ?, '[]', '[]', ?, ?)`
          ).run(
            nextId,
            occ.templateId,
            occ.type,
            occ.title,
            nextIso,
            occ.durationMinutes,
            JSON.stringify(occ.recurrence),
            JSON.stringify(nextQuestions),
            now,
            now
          );
          nextOccurrence = mapRitualOccurrence(
            db.prepare('SELECT * FROM ritual_occurrences WHERE id = ?').get(nextId) as Record<
              string,
              unknown
            >
          );
        }
      }
    });
    tx();

    const completed = mapRitualOccurrence(
      db.prepare('SELECT * FROM ritual_occurrences WHERE id = ?').get(occ.id) as Record<
        string,
        unknown
      >
    );
    scheduleGoogleCalendarAutoSync(db, config);
    res.json({ completed, nextOccurrence });
  });

  router.post('/occurrences/prune', (req, res) => {
    const body = z
      .object({
        mode: z.enum(['days', 'sprints']),
        value: z.number().int().min(0),
        dryRun: z.boolean().optional(),
      })
      .parse(req.body);

    const historyRows = db
      .prepare(
        "SELECT id, sprintId, scheduledAt, completedAt FROM ritual_occurrences WHERE status IN ('completed', 'skipped')"
      )
      .all() as Array<{
      id: string;
      sprintId: string | null;
      scheduledAt: string;
      completedAt: string | null;
    }>;

    let deletedIds: string[] = [];

    if (body.mode === 'days') {
      const cutoffMs = Date.now() - body.value * 86_400_000;
      deletedIds = historyRows
        .filter((row) => {
          const ts = Date.parse(row.completedAt || row.scheduledAt);
          return !Number.isNaN(ts) && ts < cutoffMs;
        })
        .map((r) => r.id);
    } else {
      const sprints = db
        .prepare(
          `SELECT id, startDate, endDate, completedAt
           FROM sprints
           WHERE status IN ('active', 'completed')
           ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END,
                    COALESCE(completedAt, endDate) DESC`
        )
        .all() as Array<{
        id: string;
        startDate: string;
        endDate: string;
        completedAt: string | null;
      }>;

      if (sprints.length > body.value) {
        const keptSprints = sprints.slice(0, body.value);
        const olderSprintIds = new Set(sprints.slice(body.value).map((s) => s.id));
        const oldestKeptStartMs =
          keptSprints.length > 0
            ? Math.min(...keptSprints.map((s) => Date.parse(s.startDate)))
            : Number.POSITIVE_INFINITY;

        deletedIds = historyRows
          .filter((row) => {
            if (row.sprintId && olderSprintIds.has(row.sprintId)) return true;
            if (!row.sprintId) {
              const ts = Date.parse(row.completedAt || row.scheduledAt);
              return !Number.isNaN(ts) && ts < oldestKeptStartMs;
            }
            return false;
          })
          .map((r) => r.id);
      }
    }

    if (!body.dryRun && deletedIds.length > 0) {
      const tx = db.transaction(() => {
        const stmt = db.prepare('DELETE FROM ritual_occurrences WHERE id = ?');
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

  router.delete('/occurrences/:id', (req, res) => {
    const del = db.prepare('DELETE FROM ritual_occurrences WHERE id = ?').run(req.params.id);
    if (del.changes === 0) {
      throw new DomainError(404, 'OCCURRENCE_NOT_FOUND', 'Ritual occurrence not found.');
    }
    scheduleGoogleCalendarAutoSync(db, config);
    res.json({ ok: true });
  });

  router.post(
    '/refine-suggest',
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          workItemId: z.string().min(1),
          language: z.enum(['de', 'en']).optional(),
        })
        .parse(req.body);
      const itemRow = db
        .prepare('SELECT * FROM work_items WHERE id = ?')
        .get(body.workItemId) as Record<string, unknown> | undefined;
      if (!itemRow) throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', 'Task not found.');
      const settings = getRawSettings(db);
      const apiKey = settings.geminiApiKey || config.geminiApiKey;
      if (!apiKey) {
        throw new DomainError(400, 'NO_GEMINI_API_KEY', 'No Gemini API key configured.');
      }
      const suggestion = await suggestTaskRefinement({
        apiKey,
        model: settings.geminiModel || config.geminiModel,
        item: mapWorkItem(itemRow),
        language: body.language || (settings.language === 'en' ? 'en' : 'de'),
      });
      res.json(suggestion);
    })
  );

  return router;
}
