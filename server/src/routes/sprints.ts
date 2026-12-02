import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { DbInstance } from '../db/database.js';
import { mapSprint, mapSprintTemplate } from '../db/mappers.js';
import { DomainError } from '../domain/errors.js';
import { scheduleGoogleCalendarAutoSync } from '../domain/googleCalendarSync.js';
import {
  applyPlanningProposal,
  generatePlanningProposal,
} from '../domain/planningEngine.js';
import {
  addWorkItemToSprint,
  completeSprint,
  getCompletionPreview,
  getSprintReport,
  getSprintWithDetails,
  removeWorkItemFromSprint,
  startSprint,
} from '../domain/sprintEngine.js';
import { asyncHandler } from '../middleware/errorHandler.js';

export function createSprintsRouter(db: DbInstance, config: AppConfig): Router {
  const router = Router();

  // Templates
  router.get('/templates', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM sprint_templates ORDER BY isDefault DESC, name ASC')
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map(mapSprintTemplate));
  });

  router.post('/templates', (req, res) => {
    const body = z
      .object({
        name: z.string().trim().min(1),
        durationDays: z.number().int().positive(),
        budgetMinutes: z.number().int().min(0),
        bufferMinutes: z.number().int().min(0),
        ritualTemplateIds: z.array(z.string()).optional(),
        isDefault: z.boolean().optional(),
      })
      .parse(req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      if (body.isDefault) {
        db.prepare('UPDATE sprint_templates SET isDefault = 0').run();
      }
      db.prepare(
        `INSERT INTO sprint_templates (id, name, durationDays, budgetMinutes, bufferMinutes, ritualTemplateIdsJson, isDefault, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        body.name,
        body.durationDays,
        body.budgetMinutes,
        body.bufferMinutes,
        JSON.stringify(body.ritualTemplateIds || []),
        body.isDefault ? 1 : 0,
        now,
        now
      );
    });
    tx();
    res.status(201).json(
      mapSprintTemplate(
        db.prepare('SELECT * FROM sprint_templates WHERE id = ?').get(id) as Record<
          string,
          unknown
        >
      )
    );
  });

  router.patch('/templates/:id', (req, res) => {
    const existing = db
      .prepare('SELECT * FROM sprint_templates WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) throw new DomainError(404, 'TEMPLATE_NOT_FOUND', 'Template not found.');
    const body = z
      .object({
        name: z.string().trim().min(1).optional(),
        durationDays: z.number().int().positive().optional(),
        budgetMinutes: z.number().int().min(0).optional(),
        bufferMinutes: z.number().int().min(0).optional(),
        ritualTemplateIds: z.array(z.string()).optional(),
        isDefault: z.boolean().optional(),
      })
      .parse(req.body);
    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      if (body.isDefault) {
        db.prepare('UPDATE sprint_templates SET isDefault = 0').run();
      }
      db.prepare(
        `UPDATE sprint_templates
         SET name = ?, durationDays = ?, budgetMinutes = ?, bufferMinutes = ?,
             ritualTemplateIdsJson = ?, isDefault = ?, updatedAt = ?
         WHERE id = ?`
      ).run(
        body.name ?? existing.name,
        body.durationDays ?? existing.durationDays,
        body.budgetMinutes ?? existing.budgetMinutes,
        body.bufferMinutes ?? existing.bufferMinutes,
        body.ritualTemplateIds
          ? JSON.stringify(body.ritualTemplateIds)
          : existing.ritualTemplateIdsJson,
        body.isDefault !== undefined ? (body.isDefault ? 1 : 0) : existing.isDefault,
        now,
        req.params.id
      );
    });
    tx();
    res.json(
      mapSprintTemplate(
        db.prepare('SELECT * FROM sprint_templates WHERE id = ?').get(req.params.id) as Record<
          string,
          unknown
        >
      )
    );
  });

  router.delete('/templates/:id', (req, res) => {
    const del = db.prepare('DELETE FROM sprint_templates WHERE id = ?').run(req.params.id);
    if (del.changes === 0) throw new DomainError(404, 'TEMPLATE_NOT_FOUND', 'Template not found.');
    res.json({ ok: true });
  });

  // Bulk prune completed sprint history older than X days or Y completed sprints
  router.post('/history/prune', (req, res) => {
    const body = z
      .object({
        mode: z.enum(['days', 'sprints']),
        value: z.number().int().min(0),
        dryRun: z.boolean().optional(),
      })
      .parse(req.body);

    const completedRows = db
      .prepare(
        `SELECT id, endDate, completedAt
         FROM sprints
         WHERE status = 'completed'
         ORDER BY COALESCE(completedAt, endDate) DESC`
      )
      .all() as Array<{ id: string; endDate: string; completedAt: string | null }>;

    let deletedIds: string[] = [];

    if (body.mode === 'days') {
      const cutoffMs = Date.now() - body.value * 86_400_000;
      deletedIds = completedRows
        .filter((row) => {
          const ts = Date.parse(row.completedAt || row.endDate);
          return !Number.isNaN(ts) && ts < cutoffMs;
        })
        .map((r) => r.id);
    } else {
      deletedIds = completedRows.slice(body.value).map((r) => r.id);
    }

    if (!body.dryRun && deletedIds.length > 0) {
      const tx = db.transaction(() => {
        const stmt = db.prepare("DELETE FROM sprints WHERE id = ? AND status = 'completed'");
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

  // Sprints
  router.get('/', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT * FROM sprints
         ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, startDate DESC`
      )
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map(mapSprint));
  });

  router.get('/active', (_req, res) => {
    const row = db
      .prepare("SELECT id FROM sprints WHERE status = 'active' LIMIT 1")
      .get() as { id: string } | undefined;
    if (!row) {
      res.json(null);
      return;
    }
    res.json(getSprintWithDetails(db, row.id));
  });

  router.get('/:id', (req, res) => {
    res.json(getSprintWithDetails(db, req.params.id));
  });

  router.post('/', (req, res) => {
    const body = z
      .object({
        name: z.string().trim().min(1),
        goal: z.string().optional(),
        templateId: z.string().nullable().optional(),
        startDate: z.string().min(1),
        endDate: z.string().min(1),
        budgetMinutes: z.number().int().min(0),
        bufferMinutes: z.number().int().min(0),
        startImmediately: z.boolean().optional(),
      })
      .parse(req.body);

    const id = randomUUID();
    const now = new Date().toISOString();

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO sprints (
          id, name, goal, status, templateId, startDate, endDate, budgetMinutes, bufferMinutes, createdAt, updatedAt
        ) VALUES (?, ?, ?, 'planned', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        body.name,
        body.goal ?? '',
        body.templateId ?? null,
        body.startDate,
        body.endDate,
        body.budgetMinutes,
        body.bufferMinutes,
        now,
        now
      );

      if (body.startImmediately) {
        startSprint(db, id);
      }
    });
    tx();

    scheduleGoogleCalendarAutoSync(db, config);

    res.status(201).json(getSprintWithDetails(db, id));
  });

  router.patch('/:id', (req, res) => {
    const existing = db
      .prepare('SELECT * FROM sprints WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) throw new DomainError(404, 'SPRINT_NOT_FOUND', 'Sprint not found.');
    if (String(existing.status) === 'completed') {
      throw new DomainError(409, 'SPRINT_COMPLETED', 'Completed sprints are immutable.');
    }

    const body = z
      .object({
        name: z.string().trim().min(1).optional(),
        goal: z.string().optional(),
        startDate: z.string().min(1).optional(),
        endDate: z.string().min(1).optional(),
        budgetMinutes: z.number().int().min(0).optional(),
        bufferMinutes: z.number().int().min(0).optional(),
      })
      .parse(req.body);

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE sprints
       SET name = ?, goal = ?, startDate = ?, endDate = ?, budgetMinutes = ?, bufferMinutes = ?, updatedAt = ?
       WHERE id = ?`
    ).run(
      body.name ?? existing.name,
      body.goal ?? existing.goal,
      body.startDate ?? existing.startDate,
      body.endDate ?? existing.endDate,
      body.budgetMinutes ?? existing.budgetMinutes,
      body.bufferMinutes ?? existing.bufferMinutes,
      now,
      req.params.id
    );

    scheduleGoogleCalendarAutoSync(db, config);

    res.json(getSprintWithDetails(db, req.params.id));
  });

  router.post('/:id/start', (req, res) => {
    const sprint = startSprint(db, req.params.id);
    scheduleGoogleCalendarAutoSync(db, config);
    res.json(sprint);
  });

  router.get('/:id/completion-preview', (req, res) => {
    res.json(getCompletionPreview(db, req.params.id));
  });

  router.post('/:id/complete', (req, res) => {
    const body = z
      .object({
        idempotencyKey: z.string().min(1),
        activeFocusAction: z.enum(['finish_and_book', 'discard']).optional(),
        goalAchieved: z.boolean().nullable().optional(),
        reviewNote: z.string().nullable().optional(),
        carryoverDecisions: z.array(
          z.object({
            workItemId: z.string().min(1),
            action: z.enum(['carry_over', 'return_to_backlog']),
            remainingMinutesOverride: z.number().int().min(0).nullable().optional(),
          })
        ),
        nextSprint: z.object({
          mode: z.enum(['existing', 'create', 'none']),
          existingSprintId: z.string().optional(),
          name: z.string().optional(),
          goal: z.string().optional(),
          templateId: z.string().nullable().optional(),
          startDate: z.string().optional(),
          endDate: z.string().optional(),
          budgetMinutes: z.number().int().min(0).optional(),
          bufferMinutes: z.number().int().min(0).optional(),
        }),
      })
      .parse(req.body);

    const completed = completeSprint(db, req.params.id, body);
    scheduleGoogleCalendarAutoSync(db, config);
    res.json(completed);
  });

  router.get('/:id/report', (req, res) => {
    res.json(getSprintReport(db, req.params.id));
  });

  router.post('/:id/items', (req, res) => {
    const body = z
      .object({
        workItemId: z.string().min(1),
        addedType: z.enum(['planned', 'carryover', 'mid_sprint']).optional(),
      })
      .parse(req.body);
    addWorkItemToSprint(db, req.params.id, body.workItemId, body.addedType);
    res.json(getSprintWithDetails(db, req.params.id));
  });

  router.delete('/:id/items/:workItemId', (req, res) => {
    removeWorkItemFromSprint(db, req.params.id, req.params.workItemId);
    res.json(getSprintWithDetails(db, req.params.id));
  });

  router.post(
    '/:id/planning-proposal',
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          useAi: z.boolean().optional(),
          language: z.enum(['de', 'en']).optional(),
        })
        .parse(req.body || {});
      const proposal = await generatePlanningProposal(db, req.params.id, {
        useAi: body.useAi ?? true,
        language: body.language,
        envGeminiKey: config.geminiApiKey,
        envGeminiModel: config.geminiModel,
      });
      res.json(proposal);
    })
  );

  router.post('/:id/apply-proposal', (req, res) => {
    const body = z.object({ workItemIds: z.array(z.string().min(1)) }).parse(req.body);
    applyPlanningProposal(db, req.params.id, body.workItemIds);
    res.json(getSprintWithDetails(db, req.params.id));
  });

  router.delete('/:id', (req, res) => {
    const existing = db
      .prepare('SELECT status FROM sprints WHERE id = ?')
      .get(req.params.id) as { status: string } | undefined;
    if (!existing) throw new DomainError(404, 'SPRINT_NOT_FOUND', 'Sprint not found.');
    if (existing.status === 'active') {
      throw new DomainError(
        409,
        'CANNOT_DELETE_ACTIVE_SPRINT',
        'Active sprint cannot be deleted. Complete it first.'
      );
    }
    db.prepare('DELETE FROM sprints WHERE id = ?').run(req.params.id);
    scheduleGoogleCalendarAutoSync(db, config);
    res.json({ ok: true });
  });

  return router;
}
