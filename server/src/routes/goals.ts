import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { GoalWithMilestones, Milestone, MilestoneWithProgress } from '@solo-sprints/shared';
import type { DbInstance } from '../db/database.js';
import { mapGoal, mapMilestone } from '../db/mappers.js';
import { DomainError } from '../domain/errors.js';

function listMilestonesWithProgress(db: DbInstance): MilestoneWithProgress[] {
  const milestones = (
    db.prepare('SELECT * FROM milestones ORDER BY sortOrder ASC, createdAt ASC').all() as Array<
      Record<string, unknown>
    >
  ).map(mapMilestone);

  const progressRows = db
    .prepare(
      `SELECT wi.milestoneId,
              COUNT(*) as totalTasks,
              SUM(CASE WHEN wc.category = 'done' THEN 1 ELSE 0 END) as completedTasks
       FROM work_items wi
       JOIN workflow_columns wc ON wc.id = wi.columnId
       WHERE wi.milestoneId IS NOT NULL AND wi.archived = 0
       GROUP BY wi.milestoneId`
    )
    .all() as Array<{ milestoneId: string; totalTasks: number; completedTasks: number }>;

  const progressMap = new Map(
    progressRows.map((p) => [
      p.milestoneId,
      { totalTasks: Number(p.totalTasks), completedTasks: Number(p.completedTasks || 0) },
    ])
  );

  return milestones.map((ms) => {
    const stats = progressMap.get(ms.id) || { totalTasks: 0, completedTasks: 0 };
    return { ...ms, ...stats };
  });
}

function insertMilestone(
  db: DbInstance,
  input: {
    goalId?: string | null;
    projectId?: string | null;
    title: string;
    description?: string | null;
    targetDate?: string | null;
  }
): Milestone {
  const goalId = input.goalId?.trim() || null;
  const projectId = input.projectId?.trim() || null;

  if ((goalId && projectId) || (!goalId && !projectId)) {
    throw new DomainError(
      400,
      'INVALID_MILESTONE_PARENT',
      'A milestone must belong to either a project or a goal.'
    );
  }

  if (goalId) {
    const goal = db.prepare('SELECT id FROM goals WHERE id = ?').get(goalId);
    if (!goal) throw new DomainError(404, 'GOAL_NOT_FOUND', 'Goal not found.');
  }
  if (projectId) {
    const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId);
    if (!project) throw new DomainError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
  }

  const id = randomUUID();
  const now = new Date().toISOString();
  const maxOrder = (
    projectId
      ? db
          .prepare('SELECT COALESCE(MAX(sortOrder), -1) as m FROM milestones WHERE projectId = ?')
          .get(projectId)
      : db
          .prepare('SELECT COALESCE(MAX(sortOrder), -1) as m FROM milestones WHERE goalId = ?')
          .get(goalId)
  ) as { m: number };

  db.prepare(
    `INSERT INTO milestones (id, goalId, projectId, title, description, targetDate, completedAt, sortOrder, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
  ).run(
    id,
    goalId,
    projectId,
    input.title,
    input.description ?? null,
    input.targetDate ?? null,
    maxOrder.m + 1,
    now,
    now
  );

  return mapMilestone(
    db.prepare('SELECT * FROM milestones WHERE id = ?').get(id) as Record<string, unknown>
  );
}

export function createGoalsRouter(db: DbInstance): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const goals = (
      db.prepare('SELECT * FROM goals ORDER BY createdAt DESC').all() as Array<
        Record<string, unknown>
      >
    ).map(mapGoal);

    const allMilestones = listMilestonesWithProgress(db);
    const msByGoal = new Map<string, MilestoneWithProgress[]>();
    for (const ms of allMilestones) {
      if (!ms.goalId || ms.projectId) continue;
      const list = msByGoal.get(ms.goalId) || [];
      list.push(ms);
      msByGoal.set(ms.goalId, list);
    }

    const result: GoalWithMilestones[] = goals.map((g) => ({
      ...g,
      milestones: msByGoal.get(g.id) || [],
    }));
    res.json(result);
  });

  router.get('/milestones', (_req, res) => {
    res.json(listMilestonesWithProgress(db));
  });

  router.post('/', (req, res) => {
    const body = z
      .object({
        title: z.string().trim().min(1),
        description: z.string().nullable().optional(),
        targetDate: z.string().nullable().optional(),
      })
      .parse(req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO goals (id, title, description, projectId, targetDate, status, createdAt, updatedAt)
       VALUES (?, ?, ?, NULL, ?, 'active', ?, ?)`
    ).run(id, body.title, body.description ?? null, body.targetDate ?? null, now, now);
    res
      .status(201)
      .json(mapGoal(db.prepare('SELECT * FROM goals WHERE id = ?').get(id) as Record<string, unknown>));
  });

  router.post('/milestones', (req, res) => {
    const body = z
      .object({
        goalId: z.string().nullable().optional(),
        projectId: z.string().nullable().optional(),
        title: z.string().trim().min(1),
        description: z.string().nullable().optional(),
        targetDate: z.string().nullable().optional(),
      })
      .parse(req.body);
    const created = insertMilestone(db, body);
    res.status(201).json(created);
  });

  router.post('/projects/:projectId/milestones', (req, res) => {
    const body = z
      .object({
        title: z.string().trim().min(1),
        description: z.string().nullable().optional(),
        targetDate: z.string().nullable().optional(),
      })
      .parse(req.body);
    const created = insertMilestone(db, {
      ...body,
      projectId: req.params.projectId,
      goalId: null,
    });
    res.status(201).json(created);
  });

  router.patch('/milestones/:id', (req, res) => {
    const existing = db
      .prepare('SELECT * FROM milestones WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) throw new DomainError(404, 'MILESTONE_NOT_FOUND', 'Milestone not found.');
    const body = z
      .object({
        title: z.string().trim().min(1).optional(),
        description: z.string().nullable().optional(),
        targetDate: z.string().nullable().optional(),
        completedAt: z.string().nullable().optional(),
        goalId: z.string().nullable().optional(),
        projectId: z.string().nullable().optional(),
      })
      .parse(req.body);

    let nextGoalId = existing.goalId != null ? String(existing.goalId) : null;
    let nextProjectId = existing.projectId != null ? String(existing.projectId) : null;

    if (body.goalId !== undefined || body.projectId !== undefined) {
      const rawGoal = body.goalId !== undefined ? body.goalId?.trim() || null : undefined;
      const rawProj = body.projectId !== undefined ? body.projectId?.trim() || null : undefined;

      if (rawGoal !== undefined && rawProj !== undefined) {
        if ((rawGoal && rawProj) || (!rawGoal && !rawProj)) {
          throw new DomainError(
            400,
            'INVALID_MILESTONE_PARENT',
            'A milestone must belong to either a project or a goal.'
          );
        }
        nextGoalId = rawGoal;
        nextProjectId = rawProj;
      } else if (rawProj !== undefined) {
        if (rawProj) {
          nextProjectId = rawProj;
          nextGoalId = null;
        } else {
          nextProjectId = null;
        }
      } else if (rawGoal !== undefined) {
        if (rawGoal) {
          nextGoalId = rawGoal;
          nextProjectId = null;
        } else {
          nextGoalId = null;
        }
      }

      if ((nextGoalId && nextProjectId) || (!nextGoalId && !nextProjectId)) {
        throw new DomainError(
          400,
          'INVALID_MILESTONE_PARENT',
          'A milestone must belong to either a project or a goal.'
        );
      }

      if (nextGoalId) {
        const goal = db.prepare('SELECT id FROM goals WHERE id = ?').get(nextGoalId);
        if (!goal) throw new DomainError(404, 'GOAL_NOT_FOUND', 'Goal not found.');
      }
      if (nextProjectId) {
        const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(nextProjectId);
        if (!project) throw new DomainError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      }
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE milestones
       SET goalId = ?, projectId = ?, title = ?, description = ?, targetDate = ?, completedAt = ?, updatedAt = ?
       WHERE id = ?`
    ).run(
      nextGoalId,
      nextProjectId,
      body.title ?? existing.title,
      body.description !== undefined ? body.description : existing.description,
      body.targetDate !== undefined ? body.targetDate : existing.targetDate,
      body.completedAt !== undefined ? body.completedAt : existing.completedAt,
      now,
      req.params.id
    );
    res.json(
      mapMilestone(
        db.prepare('SELECT * FROM milestones WHERE id = ?').get(req.params.id) as Record<
          string,
          unknown
        >
      )
    );
  });

  router.delete('/milestones/:id', (req, res) => {
    const del = db.prepare('DELETE FROM milestones WHERE id = ?').run(req.params.id);
    if (del.changes === 0) throw new DomainError(404, 'MILESTONE_NOT_FOUND', 'Milestone not found.');
    res.json({ ok: true });
  });

  router.patch('/:id', (req, res) => {
    const existing = db
      .prepare('SELECT * FROM goals WHERE id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) throw new DomainError(404, 'GOAL_NOT_FOUND', 'Goal not found.');
    const body = z
      .object({
        title: z.string().trim().min(1).optional(),
        description: z.string().nullable().optional(),
        targetDate: z.string().nullable().optional(),
        status: z.enum(['active', 'achieved', 'archived']).optional(),
      })
      .parse(req.body);
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE goals
       SET title = ?, description = ?, projectId = NULL, targetDate = ?, status = ?, updatedAt = ?
       WHERE id = ?`
    ).run(
      body.title ?? existing.title,
      body.description !== undefined ? body.description : existing.description,
      body.targetDate !== undefined ? body.targetDate : existing.targetDate,
      body.status ?? existing.status,
      now,
      req.params.id
    );
    res.json(
      mapGoal(db.prepare('SELECT * FROM goals WHERE id = ?').get(req.params.id) as Record<string, unknown>)
    );
  });

  router.delete('/:id', (req, res) => {
    const del = db.prepare('DELETE FROM goals WHERE id = ?').run(req.params.id);
    if (del.changes === 0) throw new DomainError(404, 'GOAL_NOT_FOUND', 'Goal not found.');
    res.json({ ok: true });
  });

  router.post('/:goalId/milestones', (req, res) => {
    const body = z
      .object({
        title: z.string().trim().min(1),
        description: z.string().nullable().optional(),
        targetDate: z.string().nullable().optional(),
      })
      .parse(req.body);
    const created = insertMilestone(db, {
      ...body,
      goalId: req.params.goalId,
      projectId: null,
    });
    res.status(201).json(created);
  });

  return router;
}
