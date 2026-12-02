import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { SprintHistoryEntry, WorkItemDetail } from '@solo-sprints/shared';
import type { AppConfig } from '../config.js';
import type { DbInstance } from '../db/database.js';
import { enrichWorkItems, mapWorkItem } from '../db/mappers.js';
import { DomainError } from '../domain/errors.js';
import { scheduleGoogleCalendarAutoSync } from '../domain/googleCalendarSync.js';
import {
  createManualTimeEntry,
  deleteTimeEntry,
  getTimeEntriesForWorkItem,
  updateTimeEntry,
} from '../domain/focusEngine.js';
import {
  addRelation,
  getRelationsForWorkItem,
  removeRelation,
} from '../domain/relations.js';
import { addWorkItemToSprint } from '../domain/sprintEngine.js';

function getDefaultOpenColumnId(db: DbInstance): string {
  const row =
    (db
      .prepare(
        "SELECT id FROM workflow_columns WHERE category = 'open' ORDER BY sortOrder ASC LIMIT 1"
      )
      .get() as { id: string } | undefined) ||
    (db.prepare('SELECT id FROM workflow_columns ORDER BY sortOrder ASC LIMIT 1').get() as
      | { id: string }
      | undefined);
  if (!row) {
    throw new DomainError(500, 'NO_COLUMNS', 'No workflow columns configured.');
  }
  return row.id;
}

function getWorkItemDetail(db: DbInstance, id: string): WorkItemDetail {
  const row = db
    .prepare('SELECT * FROM work_items WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  if (!row) {
    throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', 'Task not found.');
  }
  const [enriched] = enrichWorkItems(db, [mapWorkItem(row)]);
  const relations = getRelationsForWorkItem(db, id);
  const timeEntries = getTimeEntriesForWorkItem(db, id);

  const histRows = db
    .prepare(
      `SELECT s.id as sprintId, s.name as sprintName, s.status as sprintStatus,
              sm.addedType, sm.finalDisposition, sm.finalColumnName,
              COALESCE((SELECT SUM(te.durationSeconds) FROM time_entries te WHERE te.sprintId = s.id AND te.workItemId = sm.workItemId), 0) as loggedSecondsInSprint
       FROM sprint_memberships sm
       JOIN sprints s ON s.id = sm.sprintId
       WHERE sm.workItemId = ?
       ORDER BY s.startDate DESC`
    )
    .all(id) as Array<Record<string, unknown>>;

  const sprintHistory: SprintHistoryEntry[] = histRows.map((h) => ({
    sprintId: String(h.sprintId),
    sprintName: String(h.sprintName),
    sprintStatus: h.sprintStatus as SprintHistoryEntry['sprintStatus'],
    addedType: h.addedType as SprintHistoryEntry['addedType'],
    finalDisposition: h.finalDisposition
      ? (h.finalDisposition as SprintHistoryEntry['finalDisposition'])
      : null,
    finalColumnName: h.finalColumnName != null ? String(h.finalColumnName) : null,
    loggedSecondsInSprint: Number(h.loggedSecondsInSprint || 0),
  }));

  return {
    ...enriched,
    relations,
    timeEntries,
    sprintHistory,
  };
}

export function createWorkItemsRouter(db: DbInstance, config?: AppConfig): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    const milestoneId =
      typeof req.query.milestoneId === 'string' ? req.query.milestoneId : undefined;
    const tagId = typeof req.query.tagId === 'string' ? req.query.tagId : undefined;
    const inboxOnly = req.query.inboxOnly === 'true';
    const backlogOnly = req.query.backlogOnly === 'true';
    const needsRefinement = req.query.needsRefinement === 'true';
    const pinnedForToday = req.query.pinnedForToday === 'true';
    const includeDone = req.query.includeDone !== 'false';
    const sprintId = typeof req.query.sprintId === 'string' ? req.query.sprintId : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    let sql = `
      SELECT wi.*
      FROM work_items wi
      JOIN workflow_columns wc ON wc.id = wi.columnId
      WHERE wi.archived = 0
    `;
    const params: unknown[] = [];

    if (!includeDone) {
      sql += " AND wc.category != 'done'";
    }
    if (projectId === '__none__' || inboxOnly) {
      sql += ' AND wi.projectId IS NULL';
    } else if (projectId) {
      sql += ' AND wi.projectId = ?';
      params.push(projectId);
    }
    if (milestoneId === '__none__') {
      sql += ' AND wi.milestoneId IS NULL';
    } else if (milestoneId) {
      sql += ' AND wi.milestoneId = ?';
      params.push(milestoneId);
    }
    if (needsRefinement) {
      sql += ' AND wi.needsRefinement = 1';
    }
    if (pinnedForToday) {
      sql += ' AND wi.pinnedForToday = 1';
    }
    if (tagId) {
      sql += ' AND EXISTS (SELECT 1 FROM work_item_tags wit WHERE wit.workItemId = wi.id AND wit.tagId = ?)';
      params.push(tagId);
    }
    if (sprintId) {
      sql += ' AND EXISTS (SELECT 1 FROM sprint_memberships sm WHERE sm.workItemId = wi.id AND sm.sprintId = ?)';
      params.push(sprintId);
    }
    if (backlogOnly) {
      sql += ` AND NOT EXISTS (
        SELECT 1 FROM sprint_memberships sm
        JOIN sprints s ON s.id = sm.sprintId
        WHERE sm.workItemId = wi.id AND s.status = 'active'
      )`;
    }
    if (search) {
      sql += ' AND (LOWER(wi.title) LIKE ? OR LOWER(COALESCE(wi.description, \'\')) LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    sql += ' ORDER BY wi.backlogOrder ASC, wi.createdAt DESC';
    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    res.json(enrichWorkItems(db, rows.map(mapWorkItem)));
  });

  router.post('/quick-capture', (req, res) => {
    const body = z
      .object({
        title: z.string().trim().min(1),
        projectId: z.string().nullable().optional(),
        milestoneId: z.string().nullable().optional(),
        needsRefinement: z.boolean().optional(),
        pinnedForToday: z.boolean().optional(),
      })
      .parse(req.body);

    const milestoneId = body.milestoneId?.trim() || null;
    let resolvedProjectId = body.projectId?.trim() || null;
    if (milestoneId) {
      const ms = db
        .prepare('SELECT id, projectId FROM milestones WHERE id = ?')
        .get(milestoneId) as { id: string; projectId: string | null } | undefined;
      if (!ms) throw new DomainError(404, 'MILESTONE_NOT_FOUND', 'Milestone not found.');
      if (!resolvedProjectId && ms.projectId) {
        resolvedProjectId = ms.projectId;
      }
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    const columnId = getDefaultOpenColumnId(db);
    const minBacklog = (
      db.prepare('SELECT COALESCE(MIN(backlogOrder), 0) as m FROM work_items').get() as { m: number }
    ).m;
    const needsRefinement =
      body.needsRefinement !== undefined ? body.needsRefinement : !resolvedProjectId;

    db.prepare(
      `INSERT INTO work_items (
        id, title, projectId, milestoneId, columnId, needsRefinement, pinnedForToday,
        backlogOrder, columnOrder, archived, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
    ).run(
      id,
      body.title,
      resolvedProjectId,
      milestoneId,
      columnId,
      needsRefinement ? 1 : 0,
      body.pinnedForToday ? 1 : 0,
      minBacklog - 1,
      now,
      now
    );

    scheduleGoogleCalendarAutoSync(db, config);
    res.status(201).json(getWorkItemDetail(db, id));
  });

  router.post('/', (req, res) => {
    const body = z
      .object({
        title: z.string().trim().min(1),
        description: z.string().nullable().optional(),
        acceptanceCriteria: z.string().nullable().optional(),
        projectId: z.string().nullable().optional(),
        columnId: z.string().optional(),
        size: z.enum(['XS', 'S', 'M', 'L', 'XL']).nullable().optional(),
        complexity: z
          .enum(['easy', 'moderate', 'challenging', 'hard', 'genius'])
          .nullable()
          .optional(),
        remainingMinutes: z.number().int().min(0).nullable().optional(),
        dueDate: z.string().nullable().optional(),
        externalDependency: z.string().nullable().optional(),
        externalDependencyDate: z.string().nullable().optional(),
        needsRefinement: z.boolean().optional(),
        pinnedForToday: z.boolean().optional(),
        milestoneId: z.string().nullable().optional(),
        tagIds: z.array(z.string()).optional(),
      })
      .parse(req.body);

    const id = randomUUID();
    const now = new Date().toISOString();
    const columnId = body.columnId || getDefaultOpenColumnId(db);
    const maxBacklog = (
      db.prepare('SELECT COALESCE(MAX(backlogOrder), -1) as m FROM work_items').get() as {
        m: number;
      }
    ).m;

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO work_items (
          id, title, description, acceptanceCriteria, projectId, columnId, size, complexity,
          remainingMinutes, dueDate, externalDependency, externalDependencyDate,
          needsRefinement, pinnedForToday, milestoneId, backlogOrder, columnOrder, archived, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
      ).run(
        id,
        body.title,
        body.description ?? null,
        body.acceptanceCriteria ?? null,
        body.projectId ?? null,
        columnId,
        body.size ?? null,
        body.complexity ?? null,
        body.remainingMinutes ?? null,
        body.dueDate ?? null,
        body.externalDependency ?? null,
        body.externalDependencyDate ?? null,
        body.needsRefinement ? 1 : 0,
        body.pinnedForToday ? 1 : 0,
        body.milestoneId ?? null,
        maxBacklog + 1,
        now,
        now
      );

      if (body.tagIds && body.tagIds.length > 0) {
        const insTag = db.prepare(
          'INSERT OR IGNORE INTO work_item_tags (workItemId, tagId) VALUES (?, ?)'
        );
        for (const tagId of body.tagIds) {
          insTag.run(id, tagId);
        }
      }
    });
    tx();

    scheduleGoogleCalendarAutoSync(db, config);

    res.status(201).json(getWorkItemDetail(db, id));
  });

  router.post('/reorder-backlog', (req, res) => {
    const body = z.object({ orderedIds: z.array(z.string().min(1)) }).parse(req.body);
    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      const stmt = db.prepare('UPDATE work_items SET backlogOrder = ?, updatedAt = ? WHERE id = ?');
      body.orderedIds.forEach((id, idx) => stmt.run(idx, now, id));
    });
    tx();
    res.json({ ok: true });
  });

  router.get('/:id', (req, res) => {
    res.json(getWorkItemDetail(db, req.params.id));
  });

  router.patch('/:id', (req, res) => {
    const existing = db
      .prepare('SELECT * FROM work_items WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', 'Task not found.');

    const body = z
      .object({
        title: z.string().trim().min(1).optional(),
        description: z.string().nullable().optional(),
        acceptanceCriteria: z.string().nullable().optional(),
        projectId: z.string().nullable().optional(),
        columnId: z.string().optional(),
        size: z.enum(['XS', 'S', 'M', 'L', 'XL']).nullable().optional(),
        complexity: z
          .enum(['easy', 'moderate', 'challenging', 'hard', 'genius'])
          .nullable()
          .optional(),
        remainingMinutes: z.number().int().min(0).nullable().optional(),
        dueDate: z.string().nullable().optional(),
        externalDependency: z.string().nullable().optional(),
        externalDependencyDate: z.string().nullable().optional(),
        needsRefinement: z.boolean().optional(),
        pinnedForToday: z.boolean().optional(),
        milestoneId: z.string().nullable().optional(),
        archived: z.boolean().optional(),
        tagIds: z.array(z.string()).optional(),
      })
      .parse(req.body);

    if (body.columnId) {
      const col = db.prepare('SELECT id FROM workflow_columns WHERE id = ?').get(body.columnId);
      if (!col) throw new DomainError(404, 'COLUMN_NOT_FOUND', 'Column not found.');
    }

    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE work_items SET
          title = ?, description = ?, acceptanceCriteria = ?, projectId = ?, columnId = ?,
          size = ?, complexity = ?, remainingMinutes = ?, dueDate = ?,
          externalDependency = ?, externalDependencyDate = ?,
          needsRefinement = ?, pinnedForToday = ?, milestoneId = ?, archived = ?, updatedAt = ?
         WHERE id = ?`
      ).run(
        body.title ?? existing.title,
        body.description !== undefined ? body.description : existing.description,
        body.acceptanceCriteria !== undefined
          ? body.acceptanceCriteria
          : existing.acceptanceCriteria,
        body.projectId !== undefined ? body.projectId : existing.projectId,
        body.columnId ?? existing.columnId,
        body.size !== undefined ? body.size : existing.size,
        body.complexity !== undefined ? body.complexity : existing.complexity,
        body.remainingMinutes !== undefined ? body.remainingMinutes : existing.remainingMinutes,
        body.dueDate !== undefined ? body.dueDate : existing.dueDate,
        body.externalDependency !== undefined
          ? body.externalDependency
          : existing.externalDependency,
        body.externalDependencyDate !== undefined
          ? body.externalDependencyDate
          : existing.externalDependencyDate,
        body.needsRefinement !== undefined
          ? body.needsRefinement
            ? 1
            : 0
          : existing.needsRefinement,
        body.pinnedForToday !== undefined
          ? body.pinnedForToday
            ? 1
            : 0
          : existing.pinnedForToday,
        body.milestoneId !== undefined ? body.milestoneId : existing.milestoneId,
        body.archived !== undefined ? (body.archived ? 1 : 0) : existing.archived,
        now,
        req.params.id
      );

      if (body.tagIds !== undefined) {
        db.prepare('DELETE FROM work_item_tags WHERE workItemId = ?').run(req.params.id);
        const ins = db.prepare(
          'INSERT OR IGNORE INTO work_item_tags (workItemId, tagId) VALUES (?, ?)'
        );
        for (const t of body.tagIds) {
          ins.run(req.params.id, t);
        }
      }
    });
    tx();

    scheduleGoogleCalendarAutoSync(db, config);

    res.json(getWorkItemDetail(db, req.params.id));
  });

  router.patch('/:id/move', (req, res) => {
    const existing = db.prepare('SELECT id FROM work_items WHERE id = ?').get(req.params.id);
    if (!existing) throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', 'Task not found.');

    const body = z
      .object({
        columnId: z.string().min(1),
        columnOrder: z.number().int().optional(),
      })
      .parse(req.body);

    const col = db.prepare('SELECT id FROM workflow_columns WHERE id = ?').get(body.columnId);
    if (!col) throw new DomainError(404, 'COLUMN_NOT_FOUND', 'Target column not found.');

    const now = new Date().toISOString();
    const order =
      body.columnOrder ??
      (
        db
          .prepare('SELECT COALESCE(MAX(columnOrder), -1) as m FROM work_items WHERE columnId = ?')
          .get(body.columnId) as { m: number }
      ).m + 1;

    db.prepare(
      'UPDATE work_items SET columnId = ?, columnOrder = ?, updatedAt = ? WHERE id = ?'
    ).run(body.columnId, order, now, req.params.id);

    scheduleGoogleCalendarAutoSync(db, config);

    res.json(getWorkItemDetail(db, req.params.id));
  });

  router.post('/:id/split', (req, res) => {
    const parentRow = db
      .prepare('SELECT * FROM work_items WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!parentRow) throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', 'Task not found.');
    const parent = mapWorkItem(parentRow);

    const body = z
      .object({
        subtasks: z
          .array(
            z.object({
              title: z.string().trim().min(1),
              description: z.string().nullable().optional(),
              size: z.enum(['XS', 'S', 'M', 'L', 'XL']).nullable().optional(),
              complexity: z
                .enum(['easy', 'moderate', 'challenging', 'hard', 'genius'])
                .nullable()
                .optional(),
              needsRefinement: z.boolean().optional(),
            })
          )
          .min(1),
        parentAction: z.enum(['keep_as_parent', 'archive_parent']).default('keep_as_parent'),
      })
      .parse(req.body);

    const openColId = getDefaultOpenColumnId(db);
    const parentTags = (
      db
        .prepare('SELECT tagId FROM work_item_tags WHERE workItemId = ?')
        .all(parent.id) as Array<{ tagId: string }>
    ).map((r) => r.tagId);

    const activeOrPlannedSprints = db
      .prepare(
        `SELECT s.id, s.status
         FROM sprint_memberships sm
         JOIN sprints s ON s.id = sm.sprintId
         WHERE sm.workItemId = ? AND s.status IN ('active', 'planned')`
      )
      .all(parent.id) as Array<{ id: string; status: string }>;

    const now = new Date().toISOString();
    const createdIds: string[] = [];

    const tx = db.transaction(() => {
      // Shift downstream backlog items to insert subtasks directly after parent
      db.prepare('UPDATE work_items SET backlogOrder = backlogOrder + ? WHERE backlogOrder > ?').run(
        body.subtasks.length,
        parent.backlogOrder
      );

      const insItem = db.prepare(
        `INSERT INTO work_items (
          id, title, description, projectId, columnId, size, complexity,
          needsRefinement, pinnedForToday, milestoneId, backlogOrder, columnOrder, archived, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, 0, ?, ?)`
      );
      const insTag = db.prepare(
        'INSERT OR IGNORE INTO work_item_tags (workItemId, tagId) VALUES (?, ?)'
      );

      body.subtasks.forEach((sub, idx) => {
        const subId = randomUUID();
        createdIds.push(subId);
        insItem.run(
          subId,
          sub.title,
          sub.description ?? null,
          parent.projectId,
          openColId,
          sub.size ?? null,
          sub.complexity ?? null,
          sub.needsRefinement ? 1 : 0,
          parent.milestoneId,
          parent.backlogOrder + 1 + idx,
          now,
          now
        );
        for (const tagId of parentTags) {
          insTag.run(subId, tagId);
        }

        if (body.parentAction === 'keep_as_parent') {
          addRelation(db, subId, parent.id, 'subtask_of');
        } else {
          for (const sp of activeOrPlannedSprints) {
            addWorkItemToSprint(
              db,
              sp.id,
              subId,
              sp.status === 'active' ? 'mid_sprint' : 'planned'
            );
          }
        }
      });

      if (body.parentAction === 'archive_parent') {
        for (const sp of activeOrPlannedSprints) {
          db.prepare('DELETE FROM sprint_memberships WHERE sprintId = ? AND workItemId = ?').run(
            sp.id,
            parent.id
          );
        }
        db.prepare(
          'UPDATE work_items SET archived = 1, needsRefinement = 0, updatedAt = ? WHERE id = ?'
        ).run(now, parent.id);
      } else {
        db.prepare('UPDATE work_items SET needsRefinement = 0, updatedAt = ? WHERE id = ?').run(
          now,
          parent.id
        );
      }
    });
    tx();

    scheduleGoogleCalendarAutoSync(db, config);

    res.status(201).json({
      parent: getWorkItemDetail(db, parent.id),
      createdItems: createdIds.map((cid) => getWorkItemDetail(db, cid)),
    });
  });

  router.delete('/:id', (req, res) => {
    const del = db.prepare('DELETE FROM work_items WHERE id = ?').run(req.params.id);
    if (del.changes === 0) throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', 'Task not found.');
    scheduleGoogleCalendarAutoSync(db, config);
    res.json({ ok: true });
  });

  // Relations
  router.post('/:id/relations', (req, res) => {
    const body = z
      .object({
        targetId: z.string().min(1),
        type: z.enum(['blocks', 'subtask_of', 'related_to']),
      })
      .parse(req.body);
    const rel = addRelation(db, req.params.id, body.targetId, body.type);
    res.status(201).json(rel);
  });

  router.delete('/relations/:relationId', (req, res) => {
    removeRelation(db, req.params.relationId);
    res.json({ ok: true });
  });

  // Manual Time Entries
  router.post('/:id/time-entries', (req, res) => {
    const body = z
      .object({
        durationSeconds: z.number().int().min(0),
        sprintId: z.string().nullable().optional(),
        note: z.string().nullable().optional(),
        loggedAt: z.string().optional(),
      })
      .parse(req.body);
    const entry = createManualTimeEntry(db, {
      workItemId: req.params.id,
      durationSeconds: body.durationSeconds,
      sprintId: body.sprintId,
      note: body.note,
      loggedAt: body.loggedAt,
    });
    res.status(201).json(entry);
  });

  router.patch('/time-entries/:entryId', (req, res) => {
    const body = z
      .object({
        durationSeconds: z.number().int().min(0).optional(),
        note: z.string().nullable().optional(),
        sprintId: z.string().nullable().optional(),
        loggedAt: z.string().optional(),
      })
      .parse(req.body);
    res.json(updateTimeEntry(db, req.params.entryId, body));
  });

  router.delete('/time-entries/:entryId', (req, res) => {
    deleteTimeEntry(db, req.params.entryId);
    res.json({ ok: true });
  });

  return router;
}
