import { randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { DbInstance } from '../db/database.js';
import {
  DEFAULT_SIZE_MINUTES,
  getRawSettings,
  mapColumn,
  mapProject,
  mapSettings,
  mapTag,
  safeJsonParse,
} from '../db/mappers.js';
import { DomainError } from '../domain/errors.js';
import { listGeminiModels, normalizeGeminiModel, testGeminiConnection } from '../domain/geminiPlanner.js';
import { scheduleGoogleCalendarAutoSync } from '../domain/googleCalendarSync.js';
import { asyncHandler } from '../middleware/errorHandler.js';

function getSyncedEventCount(db: DbInstance): number {
  const row = db
    .prepare('SELECT COUNT(*) as c FROM google_calendar_sync_map')
    .get() as { c: number } | undefined;
  return Number(row?.c || 0);
}

export function createWorkspaceRouter(db: DbInstance, config: AppConfig): Router {
  const router = Router();

  router.get('/settings', (_req, res) => {
    const row = getRawSettings(db);
    res.json(
      mapSettings(
        row,
        config.geminiApiKey,
        config.googleClientId,
        config.googleClientSecret,
        getSyncedEventCount(db)
      )
    );
  });

  router.patch('/settings', (req, res) => {
    const body = z
      .object({
        language: z.enum(['de', 'en']).optional(),
        theme: z.enum(['system', 'light', 'dark']).optional(),
        textScale: z.enum(['normal', 'large', 'xl']).optional(),
        sizeMinutes: z
          .object({
            XS: z.number().int().positive().optional(),
            S: z.number().int().positive().optional(),
            M: z.number().int().positive().optional(),
            L: z.number().int().positive().optional(),
            XL: z.number().int().positive().optional(),
          })
          .optional(),
        focusBgColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        uiPrimaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        uiDetailColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        uiSurfaceColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        geminiApiKey: z.string().nullable().optional(),
        geminiModel: z.string().min(1).optional(),
        googleClientId: z.string().nullable().optional(),
        googleClientSecret: z.string().nullable().optional(),
        googleCalendarAutoSync: z.boolean().optional(),
        googleSyncIncludeTasks: z.boolean().optional(),
        regenerateCalendarFeedToken: z.boolean().optional(),
        regenerateApiToken: z.boolean().optional(),
      })
      .parse(req.body);

    const current = getRawSettings(db);
    const currentSizes = {
      ...DEFAULT_SIZE_MINUTES,
      ...safeJsonParse(current.sizeMinutesJson, {}),
    };
    const nextSizes = body.sizeMinutes ? { ...currentSizes, ...body.sizeMinutes } : currentSizes;

    const currentAutoSync =
      current.googleCalendarAutoSync === undefined || current.googleCalendarAutoSync === null
        ? 1
        : Number(current.googleCalendarAutoSync);
    const nextAutoSync =
      body.googleCalendarAutoSync !== undefined
        ? body.googleCalendarAutoSync
          ? 1
          : 0
        : currentAutoSync;

    const currentIncludeTasks =
      current.googleSyncIncludeTasks === undefined || current.googleSyncIncludeTasks === null
        ? 1
        : Number(current.googleSyncIncludeTasks);
    const nextIncludeTasks =
      body.googleSyncIncludeTasks !== undefined
        ? body.googleSyncIncludeTasks
          ? 1
          : 0
        : currentIncludeTasks;

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE workspace_settings
       SET language = ?, theme = ?, textScale = ?, sizeMinutesJson = ?,
           focusBgColor = ?, uiPrimaryColor = ?, uiDetailColor = ?, uiSurfaceColor = ?,
           geminiApiKey = ?, geminiModel = ?,
           calendarFeedToken = ?, apiToken = ?,
           googleClientId = ?, googleClientSecret = ?,
           googleCalendarAutoSync = ?, googleSyncIncludeTasks = ?, updatedAt = ?
       WHERE id = 1`
    ).run(
      body.language ?? current.language,
      body.theme ?? current.theme,
      body.textScale ?? current.textScale,
      JSON.stringify(nextSizes),
      body.focusBgColor ?? current.focusBgColor,
      body.uiPrimaryColor ?? current.uiPrimaryColor ?? '#2563eb',
      body.uiDetailColor ?? current.uiDetailColor ?? '#06b6d4',
      body.uiSurfaceColor ?? current.uiSurfaceColor ?? '#0b1120',
      body.geminiApiKey === undefined
        ? current.geminiApiKey
        : body.geminiApiKey?.trim() || null,
      body.geminiModel ? normalizeGeminiModel(body.geminiModel) : current.geminiModel,
      body.regenerateCalendarFeedToken
        ? randomBytes(18).toString('hex')
        : current.calendarFeedToken,
      body.regenerateApiToken ? randomBytes(18).toString('hex') : current.apiToken,
      body.googleClientId === undefined
        ? current.googleClientId
        : body.googleClientId?.trim() || null,
      body.googleClientSecret === undefined
        ? current.googleClientSecret
        : body.googleClientSecret?.trim() || null,
      nextAutoSync,
      nextIncludeTasks,
      now
    );

    if (
      nextAutoSync === 1 &&
      (body.googleCalendarAutoSync !== undefined || body.googleSyncIncludeTasks !== undefined)
    ) {
      scheduleGoogleCalendarAutoSync(db, config);
    }

    const updated = getRawSettings(db);
    res.json(
      mapSettings(
        updated,
        config.geminiApiKey,
        config.googleClientId,
        config.googleClientSecret,
        getSyncedEventCount(db)
      )
    );
  });

  router.post(
    '/settings/test-gemini',
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          apiKey: z.string().optional(),
          model: z.string().optional(),
        })
        .parse(req.body || {});
      const row = getRawSettings(db);
      const key = body.apiKey?.trim() || row.geminiApiKey || config.geminiApiKey || '';
      const model = body.model?.trim() || row.geminiModel || config.geminiModel;
      const result = await testGeminiConnection(key, model);
      res.json(result);
    })
  );

  router.post(
    '/settings/gemini-models',
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          apiKey: z.string().optional(),
        })
        .parse(req.body || {});
      const row = getRawSettings(db);
      const key = body.apiKey?.trim() || row.geminiApiKey || config.geminiApiKey || '';
      const result = await listGeminiModels(key);
      res.json(result);
    })
  );

  // Projects
  router.get('/projects', (req, res) => {
    const includeArchived = req.query.includeArchived === 'true';
    const sql = includeArchived
      ? 'SELECT * FROM projects ORDER BY sortOrder ASC, createdAt ASC'
      : 'SELECT * FROM projects WHERE archived = 0 ORDER BY sortOrder ASC, createdAt ASC';
    const rows = db.prepare(sql).all() as Array<Record<string, unknown>>;
    res.json(rows.map(mapProject));
  });

  router.post('/projects', (req, res) => {
    const body = z
      .object({
        goalId: z.string().nullable().optional(),
        name: z.string().trim().min(1),
        description: z.string().nullable().optional(),
        color: z.string().optional(),
        icon: z.string().nullable().optional(),
      })
      .parse(req.body);
    const goalId = body.goalId?.trim() || null;
    if (goalId) {
      const goalExists = db.prepare('SELECT id FROM goals WHERE id = ?').get(goalId);
      if (!goalExists) throw new DomainError(404, 'GOAL_NOT_FOUND', 'Goal not found.');
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    const maxOrder = (
      db.prepare('SELECT COALESCE(MAX(sortOrder), -1) as m FROM projects').get() as { m: number }
    ).m;
    db.prepare(
      `INSERT INTO projects (id, goalId, name, description, color, icon, archived, sortOrder, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    ).run(
      id,
      goalId,
      body.name,
      body.description ?? null,
      body.color || '#3b82f6',
      body.icon ?? null,
      maxOrder + 1,
      now,
      now
    );
    res
      .status(201)
      .json(mapProject(db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>));
  });

  router.patch('/projects/:id', (req, res) => {
    const existing = db
      .prepare('SELECT * FROM projects WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) throw new DomainError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
    const body = z
      .object({
        goalId: z.string().nullable().optional(),
        name: z.string().trim().min(1).optional(),
        description: z.string().nullable().optional(),
        color: z.string().optional(),
        icon: z.string().nullable().optional(),
        archived: z.boolean().optional(),
        sortOrder: z.number().int().optional(),
      })
      .parse(req.body);
    const nextGoalId =
      body.goalId !== undefined ? (body.goalId?.trim() || null) : (existing.goalId as string | null);
    if (body.goalId !== undefined && nextGoalId) {
      const goalExists = db.prepare('SELECT id FROM goals WHERE id = ?').get(nextGoalId);
      if (!goalExists) throw new DomainError(404, 'GOAL_NOT_FOUND', 'Goal not found.');
    }
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE projects
       SET goalId = ?, name = ?, description = ?, color = ?, icon = ?, archived = ?, sortOrder = ?, updatedAt = ?
       WHERE id = ?`
    ).run(
      nextGoalId,
      body.name ?? existing.name,
      body.description !== undefined ? body.description : existing.description,
      body.color ?? existing.color,
      body.icon !== undefined ? body.icon : existing.icon,
      body.archived !== undefined ? (body.archived ? 1 : 0) : existing.archived,
      body.sortOrder ?? existing.sortOrder,
      now,
      req.params.id
    );
    scheduleGoogleCalendarAutoSync(db, config);
    res.json(
      mapProject(
        db.prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id) as Record<string, unknown>
      )
    );
  });

  router.delete('/projects/:id', (req, res) => {
    const resDel = db.prepare('DELETE FROM projects WHERE id = ?').run(req.params.id);
    if (resDel.changes === 0) throw new DomainError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
    scheduleGoogleCalendarAutoSync(db, config);
    res.json({ ok: true });
  });

  // Tags
  router.get('/tags', (_req, res) => {
    const rows = db.prepare('SELECT * FROM tags ORDER BY name ASC').all() as Array<
      Record<string, unknown>
    >;
    res.json(rows.map(mapTag));
  });

  router.post('/tags', (req, res) => {
    const body = z
      .object({ name: z.string().trim().min(1), color: z.string().optional() })
      .parse(req.body);
    const existing = db
      .prepare('SELECT * FROM tags WHERE LOWER(name) = LOWER(?)')
      .get(body.name) as Record<string, unknown> | undefined;
    if (existing) {
      res.json(mapTag(existing));
      return;
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare('INSERT INTO tags (id, name, color, createdAt) VALUES (?, ?, ?, ?)').run(
      id,
      body.name,
      body.color || '#64748b',
      now
    );
    res
      .status(201)
      .json(mapTag(db.prepare('SELECT * FROM tags WHERE id = ?').get(id) as Record<string, unknown>));
  });

  router.delete('/tags/:id', (req, res) => {
    const resDel = db.prepare('DELETE FROM tags WHERE id = ?').run(req.params.id);
    if (resDel.changes === 0) throw new DomainError(404, 'TAG_NOT_FOUND', 'Tag not found.');
    res.json({ ok: true });
  });

  // Workflow Columns
  router.get('/columns', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM workflow_columns ORDER BY sortOrder ASC, createdAt ASC')
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map(mapColumn));
  });

  router.post('/columns', (req, res) => {
    const body = z
      .object({
        name: z.string().trim().min(1),
        category: z.enum(['open', 'in_progress', 'done']),
        color: z.string().optional(),
        wipLimit: z.number().int().positive().nullable().optional(),
      })
      .parse(req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    const maxOrder = (
      db.prepare('SELECT COALESCE(MAX(sortOrder), -1) as m FROM workflow_columns').get() as {
        m: number;
      }
    ).m;
    db.prepare(
      `INSERT INTO workflow_columns (id, name, category, color, sortOrder, wipLimit, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      body.name,
      body.category,
      body.color || '#64748b',
      maxOrder + 1,
      body.wipLimit ?? null,
      now,
      now
    );
    res.status(201).json(
      mapColumn(
        db.prepare('SELECT * FROM workflow_columns WHERE id = ?').get(id) as Record<string, unknown>
      )
    );
  });

  router.patch('/columns/:id', (req, res) => {
    const existing = db
      .prepare('SELECT * FROM workflow_columns WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) throw new DomainError(404, 'COLUMN_NOT_FOUND', 'Column not found.');

    const body = z
      .object({
        name: z.string().trim().min(1).optional(),
        category: z.enum(['open', 'in_progress', 'done']).optional(),
        color: z.string().optional(),
        sortOrder: z.number().int().optional(),
        wipLimit: z.number().int().positive().nullable().optional(),
      })
      .parse(req.body);

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE workflow_columns
       SET name = ?, category = ?, color = ?, sortOrder = ?, wipLimit = ?, updatedAt = ?
       WHERE id = ?`
    ).run(
      body.name ?? existing.name,
      body.category ?? existing.category,
      body.color ?? existing.color,
      body.sortOrder ?? existing.sortOrder,
      body.wipLimit !== undefined ? body.wipLimit : existing.wipLimit,
      now,
      req.params.id
    );
    res.json(
      mapColumn(
        db.prepare('SELECT * FROM workflow_columns WHERE id = ?').get(req.params.id) as Record<
          string,
          unknown
        >
      )
    );
  });

  router.post('/columns/reorder', (req, res) => {
    const body = z.object({ orderedIds: z.array(z.string().min(1)) }).parse(req.body);
    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      const stmt = db.prepare(
        'UPDATE workflow_columns SET sortOrder = ?, updatedAt = ? WHERE id = ?'
      );
      body.orderedIds.forEach((id, idx) => stmt.run(idx, now, id));
    });
    tx();
    const rows = db
      .prepare('SELECT * FROM workflow_columns ORDER BY sortOrder ASC')
      .all() as Array<Record<string, unknown>>;
    res.json(rows.map(mapColumn));
  });

  router.delete('/columns/:id', (req, res) => {
    const colId = req.params.id;
    const totalCols = (
      db.prepare('SELECT COUNT(*) as c FROM workflow_columns').get() as { c: number }
    ).c;
    if (totalCols <= 1) {
      throw new DomainError(409, 'LAST_COLUMN', 'At least one workflow column must remain.');
    }

    const col = db.prepare('SELECT id FROM workflow_columns WHERE id = ?').get(colId);
    if (!col) throw new DomainError(404, 'COLUMN_NOT_FOUND', 'Column not found.');

    const occupiedCount = (
      db.prepare('SELECT COUNT(*) as c FROM work_items WHERE columnId = ?').get(colId) as {
        c: number;
      }
    ).c;

    const targetColumnId =
      typeof req.body?.targetColumnId === 'string'
        ? req.body.targetColumnId
        : typeof req.query.targetColumnId === 'string'
          ? req.query.targetColumnId
          : undefined;

    if (occupiedCount > 0) {
      if (!targetColumnId || targetColumnId === colId) {
        throw new DomainError(
          409,
          'COLUMN_OCCUPIED',
          'Column contains tasks. Specify targetColumnId to migrate them.',
          { taskCount: occupiedCount }
        );
      }
      const targetExists = db
        .prepare('SELECT id FROM workflow_columns WHERE id = ?')
        .get(targetColumnId);
      if (!targetExists) {
        throw new DomainError(404, 'TARGET_COLUMN_NOT_FOUND', 'Target column not found.');
      }
    }

    const tx = db.transaction(() => {
      if (occupiedCount > 0 && targetColumnId) {
        db.prepare('UPDATE work_items SET columnId = ?, updatedAt = ? WHERE columnId = ?').run(
          targetColumnId,
          new Date().toISOString(),
          colId
        );
      }
      db.prepare('DELETE FROM workflow_columns WHERE id = ?').run(colId);
    });
    tx();

    res.json({ ok: true, migratedTasks: occupiedCount });
  });

  return router;
}
