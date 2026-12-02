import { randomUUID } from 'node:crypto';
import type {
  ColumnCategory,
  Project,
  RitualQuestion,
  Sidequest,
  WorkItemEnriched,
} from '@solo-sprints/shared';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { DbInstance } from '../db/database.js';
import {
  DEFAULT_SIZE_MINUTES,
  enrichWorkItems,
  getRawSettings,
  mapColumn,
  mapGoal,
  mapMilestone,
  mapProject,
  mapRitualOccurrence,
  mapRitualTemplate,
  mapSidequest,
  mapSprint,
  mapTag,
  mapWorkItem,
  safeJsonParse,
} from '../db/mappers.js';
import { DomainError } from '../domain/errors.js';
import { getActiveFocusSession } from '../domain/focusEngine.js';
import { scheduleGoogleCalendarAutoSync } from '../domain/googleCalendarSync.js';
import { computeNextFutureOccurrence } from '../domain/recurrence.js';
import { addRelation } from '../domain/relations.js';
import { addWorkItemToSprint, removeWorkItemFromSprint } from '../domain/sprintEngine.js';

export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: McpToolAnnotations;
  handler: (db: DbInstance, config: AppConfig, rawArgs: unknown) => unknown;
}

export interface McpResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export const MCP_RESOURCES: McpResourceDefinition[] = [
  {
    uri: 'solo-sprints://workspace/overview',
    name: 'Workspace Overview',
    description:
      'Goals, projects, milestones, workflow columns, tags, active/planned sprints, and workspace counts (no secrets).',
    mimeType: 'application/json',
  },
  {
    uri: 'solo-sprints://today',
    name: 'Today Summary',
    description:
      'Active focus session, active sprint tasks, pinned Today tasks, open sidequests, and scheduled rituals.',
    mimeType: 'application/json',
  },
];

const SizeEnum = z.enum(['XS', 'S', 'M', 'L', 'XL']);
const ComplexityEnum = z.enum(['easy', 'moderate', 'challenging', 'hard', 'genius']);
const ColumnCategoryEnum = z.enum(['open', 'in_progress', 'done']);
const RitualTypeEnum = z.enum(['planning', 'daily', 'refinement', 'review', 'retrospective']);
const RecurrenceFrequencyEnum = z.enum([
  'none',
  'daily',
  'weekdays',
  'weekly',
  'biweekly',
  'monthly',
  'custom_days',
]);

const RecurrenceSchema = z
  .object({
    frequency: RecurrenceFrequencyEnum,
    intervalDays: z.number().int().positive().nullable().optional(),
  })
  .nullable()
  .optional();

const RitualQuestionInputSchema = z.object({
  id: z.string().trim().min(1).optional(),
  fieldType: z
    .enum(['text', 'create_sprint_ticket', 'create_backlog_ticket', 'create_sidequest'])
    .optional(),
  promptDe: z.string().trim().min(1),
  promptEn: z.string().trim().min(1).optional(),
  placeholderDe: z.string().optional(),
  placeholderEn: z.string().optional(),
});

const RECURRENCE_JSON_SCHEMA = {
  type: ['object', 'null'],
  description: 'Recurrence rule, e.g. { "frequency": "daily" } or null.',
  properties: {
    frequency: {
      type: 'string',
      enum: ['none', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly', 'custom_days'],
    },
    intervalDays: {
      type: ['integer', 'null'],
      description: 'Required positive integer when frequency is custom_days.',
    },
  },
  required: ['frequency'],
};

const RITUAL_QUESTIONS_JSON_SCHEMA = {
  type: 'array',
  description: 'Ordered prompts shown while running this ritual.',
  items: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'Optional question ID (auto-generated if omitted).' },
      fieldType: {
        type: 'string',
        enum: ['text', 'create_sprint_ticket', 'create_backlog_ticket', 'create_sidequest'],
        description: 'Defaults to text.',
      },
      promptDe: { type: 'string', description: 'Prompt text in German.' },
      promptEn: {
        type: 'string',
        description: 'Prompt text in English (defaults to promptDe if omitted).',
      },
      placeholderDe: { type: 'string' },
      placeholderEn: { type: 'string' },
    },
    required: ['promptDe'],
  },
};

function getDefaultOpenColumnId(db: DbInstance): string {
  const row =
    (db
      .prepare(
        "SELECT id FROM workflow_columns WHERE category = 'open' ORDER BY sortOrder ASC, createdAt ASC LIMIT 1"
      )
      .get() as { id: string } | undefined) ||
    (db
      .prepare('SELECT id FROM workflow_columns ORDER BY sortOrder ASC, createdAt ASC LIMIT 1')
      .get() as { id: string } | undefined);
  if (!row) {
    throw new DomainError(500, 'NO_COLUMNS', 'No workflow columns configured.');
  }
  return row.id;
}

function resolveColumnId(
  db: DbInstance,
  input: {
    columnId?: string;
    columnName?: string;
    statusCategory?: ColumnCategory;
  }
): string {
  if (input.columnId) {
    const row = db
      .prepare('SELECT id FROM workflow_columns WHERE id = ?')
      .get(input.columnId) as { id: string } | undefined;
    if (!row) throw new DomainError(404, 'COLUMN_NOT_FOUND', `Column not found: ${input.columnId}`);
    return row.id;
  }
  if (input.columnName) {
    const row = db
      .prepare('SELECT id FROM workflow_columns WHERE LOWER(name) = LOWER(?) LIMIT 1')
      .get(input.columnName.trim()) as { id: string } | undefined;
    if (!row) {
      throw new DomainError(404, 'COLUMN_NOT_FOUND', `Column not found: ${input.columnName}`);
    }
    return row.id;
  }
  if (input.statusCategory) {
    const row = db
      .prepare(
        'SELECT id FROM workflow_columns WHERE category = ? ORDER BY sortOrder ASC, createdAt ASC LIMIT 1'
      )
      .get(input.statusCategory) as { id: string } | undefined;
    if (!row) {
      throw new DomainError(
        404,
        'COLUMN_NOT_FOUND',
        `No column with category "${input.statusCategory}" found.`
      );
    }
    return row.id;
  }
  throw new DomainError(400, 'MISSING_COLUMN', 'Column identifier is required.');
}

function resolveGoal(
  db: DbInstance,
  input: { goalId?: string | null; goalTitle?: string }
): ReturnType<typeof mapGoal> | null | undefined {
  if (input.goalId === null) return null;
  if (input.goalId !== undefined) {
    const trimmed = input.goalId.trim();
    if (!trimmed) return null;
    const row = db.prepare('SELECT * FROM goals WHERE id = ?').get(trimmed) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new DomainError(404, 'GOAL_NOT_FOUND', `Goal not found: ${trimmed}`);
    return mapGoal(row);
  }
  if (input.goalTitle !== undefined && input.goalTitle.trim()) {
    const trimmed = input.goalTitle.trim();
    const row = db
      .prepare('SELECT * FROM goals WHERE LOWER(title) = LOWER(?) LIMIT 1')
      .get(trimmed) as Record<string, unknown> | undefined;
    if (!row) throw new DomainError(404, 'GOAL_NOT_FOUND', `Goal not found: ${trimmed}`);
    return mapGoal(row);
  }
  return undefined;
}

function resolveProject(
  db: DbInstance,
  input: { projectId?: string | null; projectName?: string }
): Project | null | undefined {
  if (input.projectId === null) return null;
  if (input.projectId !== undefined) {
    const trimmed = input.projectId.trim();
    if (!trimmed) return null;
    const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(trimmed) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new DomainError(404, 'PROJECT_NOT_FOUND', `Project not found: ${trimmed}`);
    return mapProject(row);
  }
  if (input.projectName !== undefined && input.projectName.trim()) {
    const trimmed = input.projectName.trim();
    const row = db
      .prepare(
        'SELECT * FROM projects WHERE LOWER(name) = LOWER(?) ORDER BY archived ASC, createdAt ASC LIMIT 1'
      )
      .get(trimmed) as Record<string, unknown> | undefined;
    if (!row) throw new DomainError(404, 'PROJECT_NOT_FOUND', `Project not found: ${trimmed}`);
    return mapProject(row);
  }
  return undefined;
}

function resolveOrCreateTagIds(
  db: DbInstance,
  tagNames: string[]
): { tagIds: string[]; createdTags: Array<{ id: string; name: string }> } {
  const tagIds: string[] = [];
  const createdTags: Array<{ id: string; name: string }> = [];
  const seen = new Set<string>();

  for (const rawName of tagNames) {
    const name = rawName.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const existing = db
      .prepare('SELECT id FROM tags WHERE LOWER(name) = LOWER(?) LIMIT 1')
      .get(name) as { id: string } | undefined;
    if (existing) {
      tagIds.push(existing.id);
      continue;
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare('INSERT INTO tags (id, name, color, createdAt) VALUES (?, ?, ?, ?)').run(
      id,
      name,
      '#64748b',
      now
    );
    tagIds.push(id);
    createdTags.push({ id, name });
  }

  return { tagIds, createdTags };
}

function listMilestonesWithProgress(db: DbInstance) {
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

function insertMilestoneRow(
  db: DbInstance,
  input: {
    goalId?: string | null;
    projectId?: string | null;
    title: string;
    description?: string | null;
    targetDate?: string | null;
  }
) {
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
    if (!goal) throw new DomainError(404, 'GOAL_NOT_FOUND', `Goal not found: ${goalId}`);
  }
  if (projectId) {
    const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId);
    if (!project) throw new DomainError(404, 'PROJECT_NOT_FOUND', `Project not found: ${projectId}`);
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
    input.title.trim(),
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

function resolveTaskMilestone(
  db: DbInstance,
  input: {
    milestoneId?: string | null;
    milestoneTitle?: string;
    resolvedProjectId: string | null;
    resolvedGoalId: string | null;
    createMissingMilestone?: boolean;
  }
): {
  milestoneId: string | null;
  inheritedProjectId: string | null;
  autoCreatedMilestone?: ReturnType<typeof mapMilestone>;
} {
  if (input.milestoneId === null) {
    return { milestoneId: null, inheritedProjectId: null };
  }

  if (input.milestoneId !== undefined && input.milestoneId.trim()) {
    const msRow = db
      .prepare('SELECT * FROM milestones WHERE id = ?')
      .get(input.milestoneId.trim()) as Record<string, unknown> | undefined;
    if (!msRow) {
      throw new DomainError(404, 'MILESTONE_NOT_FOUND', `Milestone not found: ${input.milestoneId}`);
    }
    const ms = mapMilestone(msRow);
    return { milestoneId: ms.id, inheritedProjectId: ms.projectId };
  }

  const trimmedTitle = input.milestoneTitle?.trim();
  if (trimmedTitle) {
    if (input.resolvedProjectId) {
      const existing = db
        .prepare(
          'SELECT * FROM milestones WHERE projectId = ? AND LOWER(title) = LOWER(?) LIMIT 1'
        )
        .get(input.resolvedProjectId, trimmedTitle) as Record<string, unknown> | undefined;
      if (existing) {
        const ms = mapMilestone(existing);
        return { milestoneId: ms.id, inheritedProjectId: ms.projectId };
      }
      if (input.createMissingMilestone !== false) {
        const created = insertMilestoneRow(db, {
          projectId: input.resolvedProjectId,
          goalId: null,
          title: trimmedTitle,
        });
        return {
          milestoneId: created.id,
          inheritedProjectId: created.projectId,
          autoCreatedMilestone: created,
        };
      }
      throw new DomainError(
        404,
        'MILESTONE_NOT_FOUND',
        `Milestone "${trimmedTitle}" not found under project.`
      );
    }

    if (input.resolvedGoalId) {
      const existing = db
        .prepare(
          'SELECT * FROM milestones WHERE goalId = ? AND projectId IS NULL AND LOWER(title) = LOWER(?) LIMIT 1'
        )
        .get(input.resolvedGoalId, trimmedTitle) as Record<string, unknown> | undefined;
      if (existing) {
        const ms = mapMilestone(existing);
        return { milestoneId: ms.id, inheritedProjectId: null };
      }
      if (input.createMissingMilestone !== false) {
        const created = insertMilestoneRow(db, {
          goalId: input.resolvedGoalId,
          projectId: null,
          title: trimmedTitle,
        });
        return {
          milestoneId: created.id,
          inheritedProjectId: null,
          autoCreatedMilestone: created,
        };
      }
      throw new DomainError(
        404,
        'MILESTONE_NOT_FOUND',
        `Milestone "${trimmedTitle}" not found under goal.`
      );
    }

    const globalMatch = db
      .prepare('SELECT * FROM milestones WHERE LOWER(title) = LOWER(?) LIMIT 1')
      .get(trimmedTitle) as Record<string, unknown> | undefined;
    if (globalMatch) {
      const ms = mapMilestone(globalMatch);
      return { milestoneId: ms.id, inheritedProjectId: ms.projectId };
    }
    throw new DomainError(
      400,
      'MISSING_MILESTONE_PARENT',
      `To auto-create milestone "${trimmedTitle}", provide projectId/projectName or goalId/goalTitle.`
    );
  }

  // Direct task-to-goal assignment (goal given without project or milestone):
  // ensure a direct "Allgemein"/"General" milestone under the goal so it surfaces cleanly in UI views.
  if (input.resolvedGoalId && !input.resolvedProjectId) {
    const existingGeneral = db
      .prepare(
        "SELECT * FROM milestones WHERE goalId = ? AND projectId IS NULL AND LOWER(title) IN ('allgemein', 'general') ORDER BY sortOrder ASC LIMIT 1"
      )
      .get(input.resolvedGoalId) as Record<string, unknown> | undefined;
    if (existingGeneral) {
      const ms = mapMilestone(existingGeneral);
      return { milestoneId: ms.id, inheritedProjectId: null };
    }
    const settings = getRawSettings(db);
    const defaultTitle = settings?.language === 'en' ? 'General' : 'Allgemein';
    const created = insertMilestoneRow(db, {
      goalId: input.resolvedGoalId,
      projectId: null,
      title: defaultTitle,
    });
    return {
      milestoneId: created.id,
      inheritedProjectId: null,
      autoCreatedMilestone: created,
    };
  }

  return { milestoneId: null, inheritedProjectId: null };
}

function getWorkItemDetailRow(db: DbInstance, id: string): WorkItemEnriched {
  const row = db.prepare('SELECT * FROM work_items WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', `Task not found: ${id}`);
  return enrichWorkItems(db, [mapWorkItem(row)])[0]!;
}

function normalizeRitualQuestions(
  questions: Array<z.infer<typeof RitualQuestionInputSchema>>
): RitualQuestion[] {
  return questions.map((q, idx) => ({
    id: q.id?.trim() || `q-${idx + 1}-${randomUUID().slice(0, 6)}`,
    fieldType: q.fieldType ?? 'text',
    promptDe: q.promptDe.trim(),
    promptEn: q.promptEn?.trim() || q.promptDe.trim(),
    placeholderDe: q.placeholderDe,
    placeholderEn: q.placeholderEn,
  }));
}

function buildWorkspaceOverview(db: DbInstance) {
  const rawSettings = getRawSettings(db);
  const language = rawSettings?.language === 'en' ? 'en' : 'de';
  const sizeMinutes = {
    ...DEFAULT_SIZE_MINUTES,
    ...safeJsonParse<Record<string, number>>(rawSettings?.sizeMinutesJson, {}),
  };

  const columns = (
    db
      .prepare('SELECT * FROM workflow_columns ORDER BY sortOrder ASC, createdAt ASC')
      .all() as Array<Record<string, unknown>>
  ).map(mapColumn);

  const goals = (
    db.prepare('SELECT * FROM goals ORDER BY createdAt DESC').all() as Array<Record<string, unknown>>
  ).map(mapGoal);

  const projects = (
    db
      .prepare('SELECT * FROM projects WHERE archived = 0 ORDER BY sortOrder ASC, createdAt ASC')
      .all() as Array<Record<string, unknown>>
  ).map(mapProject);

  const milestones = listMilestonesWithProgress(db);

  const tags = (
    db.prepare('SELECT * FROM tags ORDER BY name ASC').all() as Array<Record<string, unknown>>
  ).map(mapTag);

  const activeSprintRow = db
    .prepare("SELECT * FROM sprints WHERE status = 'active' LIMIT 1")
    .get() as Record<string, unknown> | undefined;
  const plannedSprintRows = db
    .prepare("SELECT * FROM sprints WHERE status = 'planned' ORDER BY startDate ASC")
    .all() as Array<Record<string, unknown>>;

  const openTaskCount = (
    db
      .prepare(
        `SELECT COUNT(*) as c FROM work_items wi
         JOIN workflow_columns wc ON wc.id = wi.columnId
         WHERE wi.archived = 0 AND wc.category != 'done'`
      )
      .get() as { c: number }
  ).c;

  const inboxTaskCount = (
    db
      .prepare(
        `SELECT COUNT(*) as c FROM work_items wi
         JOIN workflow_columns wc ON wc.id = wi.columnId
         WHERE wi.archived = 0 AND wc.category != 'done' AND wi.projectId IS NULL AND wi.milestoneId IS NULL`
      )
      .get() as { c: number }
  ).c;

  const openSidequestsCount = (
    db.prepare("SELECT COUNT(*) as c FROM sidequests WHERE status = 'open'").get() as { c: number }
  ).c;

  const scheduledRitualsCount = (
    db.prepare("SELECT COUNT(*) as c FROM ritual_occurrences WHERE status = 'scheduled'").get() as {
      c: number;
    }
  ).c;

  return {
    language,
    sizeMinutes,
    columns,
    goals: goals.map((g) => ({
      ...g,
      milestones: milestones.filter((m) => m.goalId === g.id && !m.projectId),
    })),
    projects: projects.map((p) => ({
      ...p,
      milestones: milestones.filter((m) => m.projectId === p.id),
    })),
    milestones,
    tags,
    activeSprint: activeSprintRow ? mapSprint(activeSprintRow) : null,
    plannedSprints: plannedSprintRows.map(mapSprint),
    counts: {
      openTasks: openTaskCount,
      inboxTasks: inboxTaskCount,
      openSidequests: openSidequestsCount,
      scheduledRituals: scheduledRitualsCount,
    },
  };
}

function buildTodaySummary(db: DbInstance) {
  const activeFocus = getActiveFocusSession(db);
  const activeSprintRow = db
    .prepare("SELECT * FROM sprints WHERE status = 'active' LIMIT 1")
    .get() as Record<string, unknown> | undefined;
  const activeSprint = activeSprintRow ? mapSprint(activeSprintRow) : null;

  const activeSprintTasks = activeSprint
    ? enrichWorkItems(
        db,
        (
          db
            .prepare(
              `SELECT wi.* FROM sprint_memberships sm
               JOIN work_items wi ON wi.id = sm.workItemId
               WHERE sm.sprintId = ? AND wi.archived = 0
               ORDER BY wi.columnOrder ASC, wi.backlogOrder ASC`
            )
            .all(activeSprint.id) as Array<Record<string, unknown>>
        ).map(mapWorkItem)
      )
    : [];

  const pinnedForTodayTasks = enrichWorkItems(
    db,
    (
      db
        .prepare(
          `SELECT wi.* FROM work_items wi
           JOIN workflow_columns wc ON wc.id = wi.columnId
           WHERE wi.archived = 0 AND wi.pinnedForToday = 1 AND wc.category != 'done'
           ORDER BY wi.backlogOrder ASC, wi.createdAt DESC`
        )
        .all() as Array<Record<string, unknown>>
    ).map(mapWorkItem)
  );

  const openSidequests = (
    db
      .prepare(
        "SELECT * FROM sidequests WHERE status = 'open' ORDER BY COALESCE(dueAt, '9999') ASC, createdAt DESC"
      )
      .all() as Array<Record<string, unknown>>
  ).map(mapSidequest);

  const scheduledRituals = (
    db
      .prepare("SELECT * FROM ritual_occurrences WHERE status = 'scheduled' ORDER BY scheduledAt ASC")
      .all() as Array<Record<string, unknown>>
  ).map(mapRitualOccurrence);

  return {
    activeFocus,
    activeSprint,
    activeSprintTasks,
    pinnedForTodayTasks,
    openSidequests,
    scheduledRituals,
  };
}

export function readMcpResource(db: DbInstance, uri: string): unknown {
  if (uri === 'solo-sprints://workspace/overview') {
    return buildWorkspaceOverview(db);
  }
  if (uri === 'solo-sprints://today') {
    return buildTodaySummary(db);
  }
  throw new DomainError(404, 'RESOURCE_NOT_FOUND', `Unknown MCP resource: ${uri}`);
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'get_workspace_overview',
    description:
      'Returns all goals, projects, milestones, workflow columns, tags, active/planned sprints, and item counts. Call this first to discover existing IDs and exact names.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {},
    },
    handler: (db) => buildWorkspaceOverview(db),
  },
  {
    name: 'get_today_summary',
    description:
      'Returns the Today dashboard view: active focus session, active sprint tasks, pinned Today tasks, open sidequests, and scheduled rituals.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {},
    },
    handler: (db) => buildTodaySummary(db),
  },
  {
    name: 'list_goals_and_projects',
    description: 'Lists all goals, projects, and milestones (with task completion progress).',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        includeArchivedProjects: {
          type: 'boolean',
          description: 'Include archived projects (defaults to false).',
        },
      },
    },
    handler: (db, _config, rawArgs) => {
      const args = z
        .object({ includeArchivedProjects: z.boolean().optional() })
        .parse(rawArgs || {});
      const goals = (
        db.prepare('SELECT * FROM goals ORDER BY createdAt DESC').all() as Array<
          Record<string, unknown>
        >
      ).map(mapGoal);
      const projSql = args.includeArchivedProjects
        ? 'SELECT * FROM projects ORDER BY sortOrder ASC, createdAt ASC'
        : 'SELECT * FROM projects WHERE archived = 0 ORDER BY sortOrder ASC, createdAt ASC';
      const projects = (db.prepare(projSql).all() as Array<Record<string, unknown>>).map(
        mapProject
      );
      const milestones = listMilestonesWithProgress(db);
      return { goals, projects, milestones };
    },
  },
  {
    name: 'create_goal',
    description: 'Creates a new top-level Goal.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Title of the goal.' },
        description: { type: ['string', 'null'] },
        targetDate: {
          type: ['string', 'null'],
          description: 'Optional ISO date or datetime string (e.g. 2026-12-31).',
        },
      },
      required: ['title'],
    },
    handler: (db, _config, rawArgs) => {
      const body = z
        .object({
          title: z.string().trim().min(1),
          description: z.string().nullable().optional(),
          targetDate: z.string().nullable().optional(),
        })
        .parse(rawArgs);
      const id = randomUUID();
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO goals (id, title, description, projectId, targetDate, status, createdAt, updatedAt)
         VALUES (?, ?, ?, NULL, ?, 'active', ?, ?)`
      ).run(id, body.title, body.description ?? null, body.targetDate ?? null, now, now);
      return mapGoal(db.prepare('SELECT * FROM goals WHERE id = ?').get(id) as Record<string, unknown>);
    },
  },
  {
    name: 'update_goal',
    description: 'Updates an existing Goal (title, description, targetDate, or status).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        description: { type: ['string', 'null'] },
        targetDate: { type: ['string', 'null'] },
        status: { type: 'string', enum: ['active', 'achieved', 'archived'] },
      },
      required: ['id'],
    },
    handler: (db, _config, rawArgs) => {
      const body = z
        .object({
          id: z.string().min(1),
          title: z.string().trim().min(1).optional(),
          description: z.string().nullable().optional(),
          targetDate: z.string().nullable().optional(),
          status: z.enum(['active', 'achieved', 'archived']).optional(),
        })
        .parse(rawArgs);
      const existing = db.prepare('SELECT * FROM goals WHERE id = ?').get(body.id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new DomainError(404, 'GOAL_NOT_FOUND', `Goal not found: ${body.id}`);
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE goals SET title = ?, description = ?, projectId = NULL, targetDate = ?, status = ?, updatedAt = ? WHERE id = ?`
      ).run(
        body.title ?? existing.title,
        body.description !== undefined ? body.description : existing.description,
        body.targetDate !== undefined ? body.targetDate : existing.targetDate,
        body.status ?? existing.status,
        now,
        body.id
      );
      return mapGoal(
        db.prepare('SELECT * FROM goals WHERE id = ?').get(body.id) as Record<string, unknown>
      );
    },
  },
  {
    name: 'create_project',
    description: 'Creates a new Project, optionally assigned under an existing Goal.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Project name.' },
        goalId: { type: ['string', 'null'], description: 'Optional parent Goal ID.' },
        goalTitle: {
          type: 'string',
          description: 'Optional parent Goal title (case-insensitive lookup).',
        },
        description: { type: ['string', 'null'] },
        color: { type: 'string', description: 'Hex color, defaults to #3b82f6.' },
        icon: { type: ['string', 'null'] },
      },
      required: ['name'],
    },
    handler: (db, _config, rawArgs) => {
      const body = z
        .object({
          name: z.string().trim().min(1),
          goalId: z.string().nullable().optional(),
          goalTitle: z.string().optional(),
          description: z.string().nullable().optional(),
          color: z.string().optional(),
          icon: z.string().nullable().optional(),
        })
        .parse(rawArgs);
      const goal = resolveGoal(db, { goalId: body.goalId, goalTitle: body.goalTitle });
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
        goal?.id ?? null,
        body.name,
        body.description ?? null,
        body.color || '#3b82f6',
        body.icon ?? null,
        maxOrder + 1,
        now,
        now
      );
      return mapProject(
        db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>
      );
    },
  },
  {
    name: 'update_project',
    description: 'Updates an existing Project (name, parent goal, description, color, archived).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        goalId: { type: ['string', 'null'], description: 'Set null to make project standalone.' },
        goalTitle: { type: 'string' },
        description: { type: ['string', 'null'] },
        color: { type: 'string' },
        icon: { type: ['string', 'null'] },
        archived: { type: 'boolean' },
      },
      required: ['id'],
    },
    handler: (db, config, rawArgs) => {
      const body = z
        .object({
          id: z.string().min(1),
          name: z.string().trim().min(1).optional(),
          goalId: z.string().nullable().optional(),
          goalTitle: z.string().optional(),
          description: z.string().nullable().optional(),
          color: z.string().optional(),
          icon: z.string().nullable().optional(),
          archived: z.boolean().optional(),
        })
        .parse(rawArgs);
      const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(body.id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) {
        throw new DomainError(404, 'PROJECT_NOT_FOUND', `Project not found: ${body.id}`);
      }
      const goal = resolveGoal(db, { goalId: body.goalId, goalTitle: body.goalTitle });
      const nextGoalId =
        goal === undefined ? (existing.goalId as string | null) : goal ? goal.id : null;
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE projects
         SET goalId = ?, name = ?, description = ?, color = ?, icon = ?, archived = ?, updatedAt = ?
         WHERE id = ?`
      ).run(
        nextGoalId,
        body.name ?? existing.name,
        body.description !== undefined ? body.description : existing.description,
        body.color ?? existing.color,
        body.icon !== undefined ? body.icon : existing.icon,
        body.archived !== undefined ? (body.archived ? 1 : 0) : existing.archived,
        now,
        body.id
      );
      scheduleGoogleCalendarAutoSync(db, config);
      return mapProject(
        db.prepare('SELECT * FROM projects WHERE id = ?').get(body.id) as Record<string, unknown>
      );
    },
  },
  {
    name: 'create_milestone',
    description:
      'Creates a Milestone belonging either to a Project (projectId/projectName) OR directly to a Goal (goalId/goalTitle).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        projectId: { type: 'string' },
        projectName: { type: 'string' },
        goalId: { type: 'string' },
        goalTitle: { type: 'string' },
        description: { type: ['string', 'null'] },
        targetDate: { type: ['string', 'null'] },
      },
      required: ['title'],
    },
    handler: (db, _config, rawArgs) => {
      const body = z
        .object({
          title: z.string().trim().min(1),
          projectId: z.string().optional(),
          projectName: z.string().optional(),
          goalId: z.string().optional(),
          goalTitle: z.string().optional(),
          description: z.string().nullable().optional(),
          targetDate: z.string().nullable().optional(),
        })
        .parse(rawArgs);

      const proj = resolveProject(db, { projectId: body.projectId, projectName: body.projectName });
      const goal = resolveGoal(db, { goalId: body.goalId, goalTitle: body.goalTitle });
      if (proj && goal) {
        throw new DomainError(
          400,
          'INVALID_MILESTONE_PARENT',
          'Provide either a project OR a goal for a milestone, not both.'
        );
      }
      return insertMilestoneRow(db, {
        projectId: proj?.id ?? null,
        goalId: goal?.id ?? null,
        title: body.title,
        description: body.description,
        targetDate: body.targetDate,
      });
    },
  },
  {
    name: 'update_milestone',
    description: 'Updates a Milestone, including marking it completed or moving it to another project/goal.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        description: { type: ['string', 'null'] },
        targetDate: { type: ['string', 'null'] },
        completed: { type: 'boolean', description: 'Sets or clears completedAt.' },
        projectId: { type: ['string', 'null'] },
        goalId: { type: ['string', 'null'] },
      },
      required: ['id'],
    },
    handler: (db, _config, rawArgs) => {
      const body = z
        .object({
          id: z.string().min(1),
          title: z.string().trim().min(1).optional(),
          description: z.string().nullable().optional(),
          targetDate: z.string().nullable().optional(),
          completed: z.boolean().optional(),
          projectId: z.string().nullable().optional(),
          goalId: z.string().nullable().optional(),
        })
        .parse(rawArgs);
      const existing = db.prepare('SELECT * FROM milestones WHERE id = ?').get(body.id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) {
        throw new DomainError(404, 'MILESTONE_NOT_FOUND', `Milestone not found: ${body.id}`);
      }

      let nextGoalId = existing.goalId != null ? String(existing.goalId) : null;
      let nextProjectId = existing.projectId != null ? String(existing.projectId) : null;
      if (body.goalId !== undefined || body.projectId !== undefined) {
        const rawGoal = body.goalId !== undefined ? body.goalId?.trim() || null : undefined;
        const rawProj = body.projectId !== undefined ? body.projectId?.trim() || null : undefined;
        if (rawGoal !== undefined && rawProj !== undefined) {
          nextGoalId = rawGoal;
          nextProjectId = rawProj;
        } else if (rawProj !== undefined) {
          nextProjectId = rawProj;
          if (rawProj) nextGoalId = null;
        } else if (rawGoal !== undefined) {
          nextGoalId = rawGoal;
          if (rawGoal) nextProjectId = null;
        }
        if ((nextGoalId && nextProjectId) || (!nextGoalId && !nextProjectId)) {
          throw new DomainError(
            400,
            'INVALID_MILESTONE_PARENT',
            'A milestone must belong to either a project or a goal.'
          );
        }
        if (nextGoalId && !db.prepare('SELECT id FROM goals WHERE id = ?').get(nextGoalId)) {
          throw new DomainError(404, 'GOAL_NOT_FOUND', `Goal not found: ${nextGoalId}`);
        }
        if (
          nextProjectId &&
          !db.prepare('SELECT id FROM projects WHERE id = ?').get(nextProjectId)
        ) {
          throw new DomainError(404, 'PROJECT_NOT_FOUND', `Project not found: ${nextProjectId}`);
        }
      }

      const now = new Date().toISOString();
      const nextCompletedAt =
        body.completed !== undefined
          ? body.completed
            ? (existing.completedAt as string | null) || now
            : null
          : existing.completedAt;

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
        nextCompletedAt,
        now,
        body.id
      );
      return mapMilestone(
        db.prepare('SELECT * FROM milestones WHERE id = ?').get(body.id) as Record<string, unknown>
      );
    },
  },
  {
    name: 'list_tasks',
    description:
      'Queries tasks with filters by project, goal (includes its projects and direct milestones), milestone, sprint, inbox, Today pin, done status, refinement flag, or text search.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        projectName: { type: 'string' },
        goalId: { type: 'string' },
        goalTitle: { type: 'string' },
        milestoneId: { type: 'string' },
        sprintId: { type: 'string' },
        activeSprintOnly: { type: 'boolean' },
        inboxOnly: { type: 'boolean' },
        pinnedForToday: { type: 'boolean' },
        includeDone: { type: 'boolean', description: 'Defaults to false.' },
        needsRefinement: { type: 'boolean' },
        search: { type: 'string' },
        limit: { type: 'integer', description: 'Defaults to 100 (max 300).' },
      },
    },
    handler: (db, _config, rawArgs) => {
      const q = z
        .object({
          projectId: z.string().optional(),
          projectName: z.string().optional(),
          goalId: z.string().optional(),
          goalTitle: z.string().optional(),
          milestoneId: z.string().optional(),
          sprintId: z.string().optional(),
          activeSprintOnly: z.boolean().optional(),
          inboxOnly: z.boolean().optional(),
          pinnedForToday: z.boolean().optional(),
          includeDone: z.boolean().optional(),
          needsRefinement: z.boolean().optional(),
          search: z.string().optional(),
          limit: z.number().int().min(1).max(300).optional(),
        })
        .parse(rawArgs || {});

      const project = resolveProject(db, { projectId: q.projectId, projectName: q.projectName });
      const goal = resolveGoal(db, { goalId: q.goalId, goalTitle: q.goalTitle });

      let sql = `
        SELECT wi.*
        FROM work_items wi
        JOIN workflow_columns wc ON wc.id = wi.columnId
        WHERE wi.archived = 0
      `;
      const params: unknown[] = [];

      if (!q.includeDone) {
        sql += " AND wc.category != 'done'";
      }
      if (q.inboxOnly) {
        sql += ' AND wi.projectId IS NULL AND wi.milestoneId IS NULL';
      } else if (project) {
        sql += ' AND wi.projectId = ?';
        params.push(project.id);
      }
      if (goal) {
        sql += ` AND (
          wi.projectId IN (SELECT id FROM projects WHERE goalId = ?)
          OR wi.milestoneId IN (
            SELECT m.id FROM milestones m
            LEFT JOIN projects p ON p.id = m.projectId
            WHERE m.goalId = ? OR p.goalId = ?
          )
        )`;
        params.push(goal.id, goal.id, goal.id);
      }
      if (q.milestoneId) {
        sql += ' AND wi.milestoneId = ?';
        params.push(q.milestoneId);
      }
      if (q.sprintId) {
        sql +=
          ' AND EXISTS (SELECT 1 FROM sprint_memberships sm WHERE sm.workItemId = wi.id AND sm.sprintId = ?)';
        params.push(q.sprintId);
      }
      if (q.activeSprintOnly) {
        sql += ` AND EXISTS (
          SELECT 1 FROM sprint_memberships sm
          JOIN sprints s ON s.id = sm.sprintId
          WHERE sm.workItemId = wi.id AND s.status = 'active'
        )`;
      }
      if (q.pinnedForToday) {
        sql += ' AND wi.pinnedForToday = 1';
      }
      if (q.needsRefinement !== undefined) {
        sql += ' AND wi.needsRefinement = ?';
        params.push(q.needsRefinement ? 1 : 0);
      }
      if (q.search?.trim()) {
        const term = `%${q.search.trim().toLowerCase()}%`;
        sql += " AND (LOWER(wi.title) LIKE ? OR LOWER(COALESCE(wi.description, '')) LIKE ?)";
        params.push(term, term);
      }

      sql += ' ORDER BY wi.backlogOrder ASC, wi.createdAt DESC LIMIT ?';
      params.push(q.limit ?? 100);

      const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
      return enrichWorkItems(db, rows.map(mapWorkItem));
    },
  },
  {
    name: 'create_tasks',
    description:
      'Creates 1 to 50 fine-grained tasks atomically in one transaction. Supports shared defaults and per-task overrides for project, goal (auto-linking a direct milestone if no project is set), milestone (with optional auto-creation), general/inbox, tags, sprint assignment, and subtask linking.',
    inputSchema: {
      type: 'object',
      properties: {
        defaultProjectId: { type: ['string', 'null'] },
        defaultProjectName: { type: 'string' },
        defaultGoalId: { type: ['string', 'null'] },
        defaultGoalTitle: { type: 'string' },
        defaultMilestoneId: { type: ['string', 'null'] },
        defaultMilestoneTitle: { type: 'string' },
        defaultTagNames: { type: 'array', items: { type: 'string' } },
        defaultSize: { type: ['string', 'null'], enum: ['XS', 'S', 'M', 'L', 'XL', null] },
        defaultPinnedForToday: { type: 'boolean' },
        defaultNeedsRefinement: {
          type: 'boolean',
          description: 'Defaults to false for AI-structured tasks.',
        },
        defaultAddToActiveSprint: { type: 'boolean' },
        defaultSprintId: { type: 'string' },
        createMissingMilestone: {
          type: 'boolean',
          description: 'Auto-create milestoneTitle under project/goal if missing (default true).',
        },
        tasks: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              description: { type: ['string', 'null'] },
              acceptanceCriteria: { type: ['string', 'null'] },
              projectId: {
                type: ['string', 'null'],
                description: 'Set null to force unassigned/general task.',
              },
              projectName: { type: 'string' },
              goalId: { type: ['string', 'null'] },
              goalTitle: { type: 'string' },
              milestoneId: { type: ['string', 'null'] },
              milestoneTitle: { type: 'string' },
              size: { type: ['string', 'null'], enum: ['XS', 'S', 'M', 'L', 'XL', null] },
              complexity: {
                type: ['string', 'null'],
                enum: ['easy', 'moderate', 'challenging', 'hard', 'genius', null],
              },
              remainingMinutes: { type: ['integer', 'null'] },
              dueDate: { type: ['string', 'null'] },
              externalDependency: { type: ['string', 'null'] },
              externalDependencyDate: { type: ['string', 'null'] },
              pinnedForToday: { type: 'boolean' },
              needsRefinement: { type: 'boolean' },
              columnId: { type: 'string' },
              columnName: { type: 'string' },
              tagNames: { type: 'array', items: { type: 'string' } },
              addToActiveSprint: { type: 'boolean' },
              sprintId: { type: 'string' },
              subtaskOfTaskId: { type: 'string' },
            },
            required: ['title'],
          },
        },
      },
      required: ['tasks'],
    },
    handler: (db, config, rawArgs) => {
      const TaskInputSchema = z.object({
        title: z.string().trim().min(1),
        description: z.string().nullable().optional(),
        acceptanceCriteria: z.string().nullable().optional(),
        projectId: z.string().nullable().optional(),
        projectName: z.string().optional(),
        goalId: z.string().nullable().optional(),
        goalTitle: z.string().optional(),
        milestoneId: z.string().nullable().optional(),
        milestoneTitle: z.string().optional(),
        size: SizeEnum.nullable().optional(),
        complexity: ComplexityEnum.nullable().optional(),
        remainingMinutes: z.number().int().min(0).nullable().optional(),
        dueDate: z.string().nullable().optional(),
        externalDependency: z.string().nullable().optional(),
        externalDependencyDate: z.string().nullable().optional(),
        pinnedForToday: z.boolean().optional(),
        needsRefinement: z.boolean().optional(),
        columnId: z.string().optional(),
        columnName: z.string().optional(),
        tagNames: z.array(z.string()).optional(),
        addToActiveSprint: z.boolean().optional(),
        sprintId: z.string().optional(),
        subtaskOfTaskId: z.string().optional(),
      });

      const body = z
        .object({
          defaultProjectId: z.string().nullable().optional(),
          defaultProjectName: z.string().optional(),
          defaultGoalId: z.string().nullable().optional(),
          defaultGoalTitle: z.string().optional(),
          defaultMilestoneId: z.string().nullable().optional(),
          defaultMilestoneTitle: z.string().optional(),
          defaultTagNames: z.array(z.string()).optional(),
          defaultSize: SizeEnum.nullable().optional(),
          defaultPinnedForToday: z.boolean().optional(),
          defaultNeedsRefinement: z.boolean().optional(),
          defaultAddToActiveSprint: z.boolean().optional(),
          defaultSprintId: z.string().optional(),
          createMissingMilestone: z.boolean().optional(),
          tasks: z.array(TaskInputSchema).min(1).max(50),
        })
        .parse(rawArgs);

      const defaultOpenColId = getDefaultOpenColumnId(db);
      const createdIds: string[] = [];
      const autoCreatedMilestones: Array<{ id: string; title: string }> = [];
      const autoCreatedTags: Array<{ id: string; name: string }> = [];
      const addedToSprintIds = new Set<string>();
      const warnings: string[] = [];

      const activeSprint = db
        .prepare("SELECT id FROM sprints WHERE status = 'active' LIMIT 1")
        .get() as { id: string } | undefined;

      const tx = db.transaction(() => {
        const minBacklog = (
          db.prepare('SELECT COALESCE(MIN(backlogOrder), 0) as m FROM work_items').get() as {
            m: number;
          }
        ).m;
        const baseOrder = minBacklog - body.tasks.length;
        const now = new Date().toISOString();

        body.tasks.forEach((item, idx) => {
          const hasExplicitProject =
            item.projectId !== undefined || (item.projectName !== undefined && item.projectName.trim() !== '');
          const hasExplicitGoal =
            item.goalId !== undefined || (item.goalTitle !== undefined && item.goalTitle.trim() !== '');
          const hasExplicitMilestone =
            item.milestoneId !== undefined ||
            (item.milestoneTitle !== undefined && item.milestoneTitle.trim() !== '');

          const proj = hasExplicitProject
            ? resolveProject(db, { projectId: item.projectId, projectName: item.projectName })
            : hasExplicitGoal && item.goalId !== null
              ? undefined
              : resolveProject(db, {
                  projectId: body.defaultProjectId,
                  projectName: body.defaultProjectName,
                });

          const goal = hasExplicitGoal
            ? resolveGoal(db, { goalId: item.goalId, goalTitle: item.goalTitle })
            : proj === null
              ? undefined
              : resolveGoal(db, { goalId: body.defaultGoalId, goalTitle: body.defaultGoalTitle });

          let milestoneIdArg = hasExplicitMilestone ? item.milestoneId : body.defaultMilestoneId;
          let milestoneTitleArg = hasExplicitMilestone
            ? item.milestoneTitle
            : body.defaultMilestoneTitle;
          if (item.milestoneId === null) {
            milestoneTitleArg = undefined;
          }

          const explicitNullProject = item.projectId === null && !item.projectName;
          const initialProjectId = explicitNullProject ? null : proj?.id ?? null;
          const initialGoalId = goal ? goal.id : null;

          const msRes = resolveTaskMilestone(db, {
            milestoneId: milestoneIdArg,
            milestoneTitle: milestoneTitleArg,
            resolvedProjectId: initialProjectId,
            resolvedGoalId: initialGoalId,
            createMissingMilestone: body.createMissingMilestone,
          });
          if (msRes.autoCreatedMilestone) {
            autoCreatedMilestones.push({
              id: msRes.autoCreatedMilestone.id,
              title: msRes.autoCreatedMilestone.title,
            });
          }

          const finalProjectId = explicitNullProject
            ? null
            : initialProjectId || msRes.inheritedProjectId || null;

          const columnId =
            item.columnId || item.columnName
              ? resolveColumnId(db, { columnId: item.columnId, columnName: item.columnName })
              : defaultOpenColId;

          const size = item.size !== undefined ? item.size : body.defaultSize ?? null;
          const pinnedForToday =
            item.pinnedForToday !== undefined
              ? item.pinnedForToday
              : body.defaultPinnedForToday ?? false;
          const needsRefinement =
            item.needsRefinement !== undefined
              ? item.needsRefinement
              : body.defaultNeedsRefinement ?? false;

          const id = randomUUID();
          db.prepare(
            `INSERT INTO work_items (
              id, title, description, acceptanceCriteria, projectId, columnId, size, complexity,
              remainingMinutes, dueDate, externalDependency, externalDependencyDate,
              needsRefinement, pinnedForToday, milestoneId, backlogOrder, columnOrder, archived, createdAt, updatedAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
          ).run(
            id,
            item.title,
            item.description ?? null,
            item.acceptanceCriteria ?? null,
            finalProjectId,
            columnId,
            size,
            item.complexity ?? null,
            item.remainingMinutes ?? null,
            item.dueDate ?? null,
            item.externalDependency ?? null,
            item.externalDependencyDate ?? null,
            needsRefinement ? 1 : 0,
            pinnedForToday ? 1 : 0,
            msRes.milestoneId,
            baseOrder + idx,
            now,
            now
          );

          const tagNames = item.tagNames !== undefined ? item.tagNames : body.defaultTagNames || [];
          if (tagNames.length > 0) {
            const tagRes = resolveOrCreateTagIds(db, tagNames);
            autoCreatedTags.push(...tagRes.createdTags);
            const insTag = db.prepare(
              'INSERT OR IGNORE INTO work_item_tags (workItemId, tagId) VALUES (?, ?)'
            );
            for (const tid of tagRes.tagIds) {
              insTag.run(id, tid);
            }
          }

          if (item.subtaskOfTaskId) {
            addRelation(db, id, item.subtaskOfTaskId, 'subtask_of');
          }

          const targetSprintId = item.sprintId || body.defaultSprintId;
          const wantsActiveSprint =
            item.addToActiveSprint !== undefined
              ? item.addToActiveSprint
              : body.defaultAddToActiveSprint ?? false;

          if (targetSprintId) {
            addWorkItemToSprint(db, targetSprintId, id);
            addedToSprintIds.add(targetSprintId);
          } else if (wantsActiveSprint) {
            if (activeSprint) {
              addWorkItemToSprint(db, activeSprint.id, id);
              addedToSprintIds.add(activeSprint.id);
            } else if (!warnings.some((w) => w.includes('active sprint'))) {
              warnings.push('No active sprint found; tasks were created in Backlog.');
            }
          }

          createdIds.push(id);
        });
      });
      tx();

      scheduleGoogleCalendarAutoSync(db, config);

      const createdRows = createdIds.map((id) =>
        mapWorkItem(db.prepare('SELECT * FROM work_items WHERE id = ?').get(id) as Record<string, unknown>)
      );

      return {
        createdCount: createdIds.length,
        tasks: enrichWorkItems(db, createdRows),
        autoCreatedMilestones,
        autoCreatedTags,
        addedToSprintIds: Array.from(addedToSprintIds),
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    },
  },
  {
    name: 'update_task',
    description:
      'Updates an existing task (title, status/column, project, goal, milestone, size, dueDate, tags, active sprint membership, archive, etc.).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        description: { type: ['string', 'null'] },
        acceptanceCriteria: { type: ['string', 'null'] },
        projectId: { type: ['string', 'null'] },
        projectName: { type: 'string' },
        goalId: { type: 'string' },
        goalTitle: { type: 'string' },
        milestoneId: { type: ['string', 'null'] },
        milestoneTitle: { type: 'string' },
        columnId: { type: 'string' },
        columnName: { type: 'string' },
        statusCategory: { type: 'string', enum: ['open', 'in_progress', 'done'] },
        size: { type: ['string', 'null'], enum: ['XS', 'S', 'M', 'L', 'XL', null] },
        complexity: {
          type: ['string', 'null'],
          enum: ['easy', 'moderate', 'challenging', 'hard', 'genius', null],
        },
        remainingMinutes: { type: ['integer', 'null'] },
        dueDate: { type: ['string', 'null'] },
        externalDependency: { type: ['string', 'null'] },
        externalDependencyDate: { type: ['string', 'null'] },
        needsRefinement: { type: 'boolean' },
        pinnedForToday: { type: 'boolean' },
        archived: { type: 'boolean' },
        tagNames: { type: 'array', items: { type: 'string' } },
        addToActiveSprint: { type: 'boolean' },
        removeFromActiveSprint: { type: 'boolean' },
      },
      required: ['id'],
    },
    handler: (db, config, rawArgs) => {
      const body = z
        .object({
          id: z.string().min(1),
          title: z.string().trim().min(1).optional(),
          description: z.string().nullable().optional(),
          acceptanceCriteria: z.string().nullable().optional(),
          projectId: z.string().nullable().optional(),
          projectName: z.string().optional(),
          goalId: z.string().optional(),
          goalTitle: z.string().optional(),
          milestoneId: z.string().nullable().optional(),
          milestoneTitle: z.string().optional(),
          columnId: z.string().optional(),
          columnName: z.string().optional(),
          statusCategory: ColumnCategoryEnum.optional(),
          size: SizeEnum.nullable().optional(),
          complexity: ComplexityEnum.nullable().optional(),
          remainingMinutes: z.number().int().min(0).nullable().optional(),
          dueDate: z.string().nullable().optional(),
          externalDependency: z.string().nullable().optional(),
          externalDependencyDate: z.string().nullable().optional(),
          needsRefinement: z.boolean().optional(),
          pinnedForToday: z.boolean().optional(),
          archived: z.boolean().optional(),
          tagNames: z.array(z.string()).optional(),
          addToActiveSprint: z.boolean().optional(),
          removeFromActiveSprint: z.boolean().optional(),
        })
        .parse(rawArgs);

      const existing = db.prepare('SELECT * FROM work_items WHERE id = ?').get(body.id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) {
        throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', `Task not found: ${body.id}`);
      }

      const tx = db.transaction(() => {
        const hasProjectArg = body.projectId !== undefined || body.projectName !== undefined;
        const proj = hasProjectArg
          ? resolveProject(db, { projectId: body.projectId, projectName: body.projectName })
          : undefined;
        let nextProjectId =
          proj === undefined ? (existing.projectId as string | null) : proj ? proj.id : null;

        const hasGoalArg = body.goalId !== undefined || body.goalTitle !== undefined;
        const goal = hasGoalArg
          ? resolveGoal(db, { goalId: body.goalId, goalTitle: body.goalTitle })
          : undefined;

        let nextMilestoneId = existing.milestoneId as string | null;
        if (body.milestoneId === null) {
          nextMilestoneId = null;
        } else if (
          body.milestoneId !== undefined ||
          body.milestoneTitle !== undefined ||
          goal
        ) {
          const msRes = resolveTaskMilestone(db, {
            milestoneId: body.milestoneId,
            milestoneTitle: body.milestoneTitle,
            resolvedProjectId: goal && !hasProjectArg ? null : nextProjectId,
            resolvedGoalId: goal ? goal.id : null,
            createMissingMilestone: true,
          });
          nextMilestoneId = msRes.milestoneId;
          if (goal && !hasProjectArg) {
            nextProjectId = null;
          } else if (!hasProjectArg && msRes.inheritedProjectId) {
            nextProjectId = msRes.inheritedProjectId;
          }
        }

        const nextColumnId =
          body.columnId || body.columnName || body.statusCategory
            ? resolveColumnId(db, {
                columnId: body.columnId,
                columnName: body.columnName,
                statusCategory: body.statusCategory,
              })
            : String(existing.columnId);

        const now = new Date().toISOString();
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
          nextProjectId,
          nextColumnId,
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
          nextMilestoneId,
          body.archived !== undefined ? (body.archived ? 1 : 0) : existing.archived,
          now,
          body.id
        );

        if (body.tagNames !== undefined) {
          db.prepare('DELETE FROM work_item_tags WHERE workItemId = ?').run(body.id);
          const { tagIds } = resolveOrCreateTagIds(db, body.tagNames);
          const insTag = db.prepare(
            'INSERT OR IGNORE INTO work_item_tags (workItemId, tagId) VALUES (?, ?)'
          );
          for (const tid of tagIds) {
            insTag.run(body.id, tid);
          }
        }

        if (body.addToActiveSprint || body.removeFromActiveSprint) {
          const active = db
            .prepare("SELECT id FROM sprints WHERE status = 'active' LIMIT 1")
            .get() as { id: string } | undefined;
          if (!active) {
            throw new DomainError(404, 'NO_ACTIVE_SPRINT', 'No active sprint found.');
          }
          if (body.removeFromActiveSprint) {
            removeWorkItemFromSprint(db, active.id, body.id);
          } else if (body.addToActiveSprint) {
            addWorkItemToSprint(db, active.id, body.id);
          }
        }
      });
      tx();

      scheduleGoogleCalendarAutoSync(db, config);
      return getWorkItemDetailRow(db, body.id);
    },
  },
  {
    name: 'split_task',
    description:
      'Splits an existing task into 1 to 30 fine-grained subtasks inheriting project, milestone, and tags.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        subtasks: {
          type: 'array',
          minItems: 1,
          maxItems: 30,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              description: { type: ['string', 'null'] },
              size: { type: ['string', 'null'], enum: ['XS', 'S', 'M', 'L', 'XL', null] },
              complexity: {
                type: ['string', 'null'],
                enum: ['easy', 'moderate', 'challenging', 'hard', 'genius', null],
              },
              needsRefinement: { type: 'boolean' },
            },
            required: ['title'],
          },
        },
        parentAction: {
          type: 'string',
          enum: ['keep_as_parent', 'archive_parent'],
          description: 'Defaults to keep_as_parent (links each subtask via subtask_of).',
        },
      },
      required: ['taskId', 'subtasks'],
    },
    handler: (db, config, rawArgs) => {
      const body = z
        .object({
          taskId: z.string().min(1),
          subtasks: z
            .array(
              z.object({
                title: z.string().trim().min(1),
                description: z.string().nullable().optional(),
                size: SizeEnum.nullable().optional(),
                complexity: ComplexityEnum.nullable().optional(),
                needsRefinement: z.boolean().optional(),
              })
            )
            .min(1)
            .max(30),
          parentAction: z.enum(['keep_as_parent', 'archive_parent']).default('keep_as_parent'),
        })
        .parse(rawArgs);

      const parentRow = db
        .prepare('SELECT * FROM work_items WHERE id = ?')
        .get(body.taskId) as Record<string, unknown> | undefined;
      if (!parentRow) {
        throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', `Task not found: ${body.taskId}`);
      }
      const parent = mapWorkItem(parentRow);
      const openColId = getDefaultOpenColumnId(db);
      const parentTags = (
        db.prepare('SELECT tagId FROM work_item_tags WHERE workItemId = ?').all(parent.id) as Array<{
          tagId: string;
        }>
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
      return {
        parent: getWorkItemDetailRow(db, parent.id),
        createdItems: createdIds.map((cid) => getWorkItemDetailRow(db, cid)),
      };
    },
  },
  {
    name: 'delete_task',
    description: 'Permanently deletes a task by ID.',
    annotations: { destructiveHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
      },
      required: ['id'],
    },
    handler: (db, config, rawArgs) => {
      const body = z.object({ id: z.string().min(1) }).parse(rawArgs);
      const del = db.prepare('DELETE FROM work_items WHERE id = ?').run(body.id);
      if (del.changes === 0) {
        throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', `Task not found: ${body.id}`);
      }
      scheduleGoogleCalendarAutoSync(db, config);
      return { ok: true, id: body.id };
    },
  },
  {
    name: 'list_sidequests',
    description: 'Lists Sidequests filtered by status (open, done, or all) and optional search text.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['open', 'done', 'all'], description: 'Defaults to open.' },
        search: { type: 'string' },
      },
    },
    handler: (db, _config, rawArgs) => {
      const q = z
        .object({
          status: z.enum(['open', 'done', 'all']).default('open'),
          search: z.string().optional(),
        })
        .parse(rawArgs || {});

      let sql = 'SELECT * FROM sidequests WHERE 1=1';
      const params: unknown[] = [];
      if (q.status !== 'all') {
        sql += ' AND status = ?';
        params.push(q.status);
      }
      if (q.search?.trim()) {
        const term = `%${q.search.trim().toLowerCase()}%`;
        sql += " AND (LOWER(title) LIKE ? OR LOWER(COALESCE(notes, '')) LIKE ?)";
        params.push(term, term);
      }
      sql +=
        " ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, COALESCE(dueAt, '9999') ASC, createdAt DESC";
      const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
      return rows.map(mapSidequest);
    },
  },
  {
    name: 'create_sidequests',
    description: 'Creates 1 to 50 Sidequests (with optional dueAt, reminderAt, and recurrence) in one transaction.',
    inputSchema: {
      type: 'object',
      properties: {
        sidequests: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              notes: { type: ['string', 'null'] },
              dueAt: { type: ['string', 'null'], description: 'ISO datetime string.' },
              reminderAt: { type: ['string', 'null'], description: 'ISO datetime string.' },
              recurrence: RECURRENCE_JSON_SCHEMA,
            },
            required: ['title'],
          },
        },
      },
      required: ['sidequests'],
    },
    handler: (db, config, rawArgs) => {
      const body = z
        .object({
          sidequests: z
            .array(
              z.object({
                title: z.string().trim().min(1),
                notes: z.string().nullable().optional(),
                dueAt: z.string().nullable().optional(),
                reminderAt: z.string().nullable().optional(),
                recurrence: RecurrenceSchema,
              })
            )
            .min(1)
            .max(50),
        })
        .parse(rawArgs);

      const created: Sidequest[] = [];
      const tx = db.transaction(() => {
        const now = new Date().toISOString();
        const ins = db.prepare(
          `INSERT INTO sidequests (
            id, title, notes, dueAt, reminderAt, recurrenceJson, status, completedAt, convertedWorkItemId, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, 'open', NULL, NULL, ?, ?)`
        );
        for (const sq of body.sidequests) {
          const id = randomUUID();
          ins.run(
            id,
            sq.title,
            sq.notes ?? null,
            sq.dueAt ?? null,
            sq.reminderAt ?? null,
            sq.recurrence ? JSON.stringify(sq.recurrence) : null,
            now,
            now
          );
          created.push(
            mapSidequest(
              db.prepare('SELECT * FROM sidequests WHERE id = ?').get(id) as Record<string, unknown>
            )
          );
        }
      });
      tx();

      scheduleGoogleCalendarAutoSync(db, config);
      return { createdCount: created.length, sidequests: created };
    },
  },
  {
    name: 'update_sidequest',
    description: 'Updates a Sidequest (title, notes, dueAt, reminderAt, or recurrence).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        notes: { type: ['string', 'null'] },
        dueAt: { type: ['string', 'null'] },
        reminderAt: { type: ['string', 'null'] },
        recurrence: RECURRENCE_JSON_SCHEMA,
      },
      required: ['id'],
    },
    handler: (db, config, rawArgs) => {
      const body = z
        .object({
          id: z.string().min(1),
          title: z.string().trim().min(1).optional(),
          notes: z.string().nullable().optional(),
          dueAt: z.string().nullable().optional(),
          reminderAt: z.string().nullable().optional(),
          recurrence: RecurrenceSchema,
        })
        .parse(rawArgs);
      const existing = db.prepare('SELECT * FROM sidequests WHERE id = ?').get(body.id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) {
        throw new DomainError(404, 'SIDEQUEST_NOT_FOUND', `Sidequest not found: ${body.id}`);
      }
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
        body.id
      );
      scheduleGoogleCalendarAutoSync(db, config);
      return mapSidequest(
        db.prepare('SELECT * FROM sidequests WHERE id = ?').get(body.id) as Record<string, unknown>
      );
    },
  },
  {
    name: 'toggle_sidequest_complete',
    description:
      'Toggles a Sidequest between open and done; for recurring open sidequests, catches up skipped days and schedules the next future occurrence.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
      },
      required: ['id'],
    },
    handler: (db, config, rawArgs) => {
      const body = z.object({ id: z.string().min(1) }).parse(rawArgs);
      const existingRow = db.prepare('SELECT * FROM sidequests WHERE id = ?').get(body.id) as
        | Record<string, unknown>
        | undefined;
      if (!existingRow) {
        throw new DomainError(404, 'SIDEQUEST_NOT_FOUND', `Sidequest not found: ${body.id}`);
      }
      const sq = mapSidequest(existingRow);

      const nowDate = new Date();
      const now = nowDate.toISOString();
      let nextSidequest: Sidequest | null = null;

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
      return { sidequest: updated, nextSidequest };
    },
  },
  {
    name: 'delete_sidequest',
    description: 'Permanently deletes a Sidequest by ID.',
    annotations: { destructiveHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
      },
      required: ['id'],
    },
    handler: (db, config, rawArgs) => {
      const body = z.object({ id: z.string().min(1) }).parse(rawArgs);
      const del = db.prepare('DELETE FROM sidequests WHERE id = ?').run(body.id);
      if (del.changes === 0) {
        throw new DomainError(404, 'SIDEQUEST_NOT_FOUND', `Sidequest not found: ${body.id}`);
      }
      scheduleGoogleCalendarAutoSync(db, config);
      return { ok: true, id: body.id };
    },
  },
  {
    name: 'list_rituals',
    description: 'Lists configured Ritual Templates and Ritual Occurrences.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        includeTemplates: { type: 'boolean', description: 'Defaults to true.' },
        occurrenceStatus: {
          type: 'string',
          enum: ['scheduled', 'completed', 'skipped', 'all'],
          description: 'Defaults to scheduled.',
        },
        limit: { type: 'integer', description: 'Max occurrences to return (default 50, max 200).' },
      },
    },
    handler: (db, _config, rawArgs) => {
      const q = z
        .object({
          includeTemplates: z.boolean().default(true),
          occurrenceStatus: z.enum(['scheduled', 'completed', 'skipped', 'all']).default('scheduled'),
          limit: z.number().int().min(1).max(200).default(50),
        })
        .parse(rawArgs || {});

      const templates = q.includeTemplates
        ? (
            db
              .prepare('SELECT * FROM ritual_templates ORDER BY isDefault DESC, type ASC, name ASC')
              .all() as Array<Record<string, unknown>>
          ).map(mapRitualTemplate)
        : [];

      let sql = 'SELECT * FROM ritual_occurrences';
      const params: unknown[] = [];
      if (q.occurrenceStatus !== 'all') {
        sql += ' WHERE status = ?';
        params.push(q.occurrenceStatus);
      }
      sql += ' ORDER BY scheduledAt DESC LIMIT ?';
      params.push(q.limit);

      const occurrences = (db.prepare(sql).all(...params) as Array<Record<string, unknown>>).map(
        mapRitualOccurrence
      );

      return { templates, occurrences };
    },
  },
  {
    name: 'create_ritual_template',
    description:
      'Creates a configurable Ritual Template (planning, daily, refinement, review, retrospective) with duration, recurrence, and checklist questions.',
    inputSchema: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          enum: ['planning', 'daily', 'refinement', 'review', 'retrospective'],
        },
        name: { type: 'string' },
        defaultDurationMinutes: { type: 'integer', description: 'Defaults to 15.' },
        recurrence: RECURRENCE_JSON_SCHEMA,
        questions: RITUAL_QUESTIONS_JSON_SCHEMA,
      },
      required: ['type', 'name'],
    },
    handler: (db, _config, rawArgs) => {
      const body = z
        .object({
          type: RitualTypeEnum,
          name: z.string().trim().min(1),
          defaultDurationMinutes: z.number().int().positive().default(15),
          recurrence: RecurrenceSchema,
          questions: z.array(RitualQuestionInputSchema).default([]),
        })
        .parse(rawArgs);

      const normalizedQuestions = normalizeRitualQuestions(body.questions);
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
        JSON.stringify(normalizedQuestions),
        now,
        now
      );

      return mapRitualTemplate(
        db.prepare('SELECT * FROM ritual_templates WHERE id = ?').get(id) as Record<
          string,
          unknown
        >
      );
    },
  },
  {
    name: 'update_ritual_template',
    description: 'Updates a Ritual Template (name, duration, recurrence, or checklist questions).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        defaultDurationMinutes: { type: 'integer' },
        recurrence: RECURRENCE_JSON_SCHEMA,
        questions: RITUAL_QUESTIONS_JSON_SCHEMA,
      },
      required: ['id'],
    },
    handler: (db, _config, rawArgs) => {
      const body = z
        .object({
          id: z.string().min(1),
          name: z.string().trim().min(1).optional(),
          defaultDurationMinutes: z.number().int().positive().optional(),
          recurrence: RecurrenceSchema,
          questions: z.array(RitualQuestionInputSchema).optional(),
        })
        .parse(rawArgs);

      const existing = db.prepare('SELECT * FROM ritual_templates WHERE id = ?').get(body.id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) {
        throw new DomainError(404, 'TEMPLATE_NOT_FOUND', `Ritual template not found: ${body.id}`);
      }

      const now = new Date().toISOString();
      const questionsJson =
        body.questions !== undefined
          ? JSON.stringify(normalizeRitualQuestions(body.questions))
          : existing.questionsJson;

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
        questionsJson,
        now,
        body.id
      );

      return mapRitualTemplate(
        db.prepare('SELECT * FROM ritual_templates WHERE id = ?').get(body.id) as Record<
          string,
          unknown
        >
      );
    },
  },
  {
    name: 'delete_ritual_template',
    description: 'Deletes a Ritual Template by ID.',
    annotations: { destructiveHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
      },
      required: ['id'],
    },
    handler: (db, _config, rawArgs) => {
      const body = z.object({ id: z.string().min(1) }).parse(rawArgs);
      const del = db.prepare('DELETE FROM ritual_templates WHERE id = ?').run(body.id);
      if (del.changes === 0) {
        throw new DomainError(404, 'TEMPLATE_NOT_FOUND', `Ritual template not found: ${body.id}`);
      }
      return { ok: true, id: body.id };
    },
  },
  {
    name: 'create_ritual_occurrence',
    description:
      'Schedules a Ritual Occurrence (from templateId/templateName or direct type + title) and triggers calendar sync.',
    inputSchema: {
      type: 'object',
      properties: {
        templateId: { type: 'string' },
        templateName: { type: 'string' },
        type: {
          type: 'string',
          enum: ['planning', 'daily', 'refinement', 'review', 'retrospective'],
        },
        title: { type: 'string' },
        sprintId: { type: ['string', 'null'] },
        scheduledAt: { type: 'string', description: 'ISO datetime string; defaults to now.' },
        durationMinutes: { type: 'integer' },
        recurrence: RECURRENCE_JSON_SCHEMA,
        notes: { type: ['string', 'null'] },
      },
    },
    handler: (db, config, rawArgs) => {
      const body = z
        .object({
          templateId: z.string().optional(),
          templateName: z.string().optional(),
          type: RitualTypeEnum.optional(),
          title: z.string().trim().min(1).optional(),
          sprintId: z.string().nullable().optional(),
          scheduledAt: z.string().optional(),
          durationMinutes: z.number().int().positive().optional(),
          recurrence: RecurrenceSchema,
          notes: z.string().nullable().optional(),
        })
        .parse(rawArgs || {});

      let tpl = null;
      if (body.templateId) {
        const tplRow = db
          .prepare('SELECT * FROM ritual_templates WHERE id = ?')
          .get(body.templateId) as Record<string, unknown> | undefined;
        if (!tplRow) {
          throw new DomainError(
            404,
            'TEMPLATE_NOT_FOUND',
            `Ritual template not found: ${body.templateId}`
          );
        }
        tpl = mapRitualTemplate(tplRow);
      } else if (body.templateName?.trim()) {
        const tplRow = db
          .prepare('SELECT * FROM ritual_templates WHERE LOWER(name) = LOWER(?) LIMIT 1')
          .get(body.templateName.trim()) as Record<string, unknown> | undefined;
        if (!tplRow) {
          throw new DomainError(
            404,
            'TEMPLATE_NOT_FOUND',
            `Ritual template not found: ${body.templateName}`
          );
        }
        tpl = mapRitualTemplate(tplRow);
      }

      const type = body.type || tpl?.type;
      if (!type) {
        throw new DomainError(
          400,
          'MISSING_RITUAL_TYPE',
          'Either templateId/templateName or type is required.'
        );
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
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', NULL, NULL, ?, '[]', '[]', ?, ?, ?)`
      ).run(
        id,
        tpl?.id ?? null,
        type,
        title,
        body.sprintId !== undefined ? body.sprintId : activeSprint?.id ?? null,
        body.scheduledAt || now,
        durationMinutes,
        recurrence ? JSON.stringify(recurrence) : null,
        JSON.stringify(questions),
        body.notes ?? null,
        now,
        now
      );

      scheduleGoogleCalendarAutoSync(db, config);
      return mapRitualOccurrence(
        db.prepare('SELECT * FROM ritual_occurrences WHERE id = ?').get(id) as Record<
          string,
          unknown
        >
      );
    },
  },
  {
    name: 'update_ritual_occurrence',
    description: 'Updates a scheduled Ritual Occurrence (title, scheduledAt, duration, recurrence, status, notes).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        scheduledAt: { type: 'string' },
        durationMinutes: { type: 'integer' },
        recurrence: RECURRENCE_JSON_SCHEMA,
        status: { type: 'string', enum: ['scheduled', 'skipped'] },
        notes: { type: ['string', 'null'] },
      },
      required: ['id'],
    },
    handler: (db, config, rawArgs) => {
      const body = z
        .object({
          id: z.string().min(1),
          title: z.string().trim().min(1).optional(),
          scheduledAt: z.string().optional(),
          durationMinutes: z.number().int().positive().optional(),
          recurrence: RecurrenceSchema,
          status: z.enum(['scheduled', 'skipped']).optional(),
          notes: z.string().nullable().optional(),
        })
        .parse(rawArgs);

      const existing = db
        .prepare('SELECT * FROM ritual_occurrences WHERE id = ?')
        .get(body.id) as Record<string, unknown> | undefined;
      if (!existing) {
        throw new DomainError(
          404,
          'OCCURRENCE_NOT_FOUND',
          `Ritual occurrence not found: ${body.id}`
        );
      }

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
        body.id
      );

      scheduleGoogleCalendarAutoSync(db, config);
      return mapRitualOccurrence(
        db.prepare('SELECT * FROM ritual_occurrences WHERE id = ?').get(body.id) as Record<
          string,
          unknown
        >
      );
    },
  },
  {
    name: 'delete_ritual_occurrence',
    description: 'Deletes a Ritual Occurrence by ID and triggers calendar sync.',
    annotations: { destructiveHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
      },
      required: ['id'],
    },
    handler: (db, config, rawArgs) => {
      const body = z.object({ id: z.string().min(1) }).parse(rawArgs);
      const del = db.prepare('DELETE FROM ritual_occurrences WHERE id = ?').run(body.id);
      if (del.changes === 0) {
        throw new DomainError(
          404,
          'OCCURRENCE_NOT_FOUND',
          `Ritual occurrence not found: ${body.id}`
        );
      }
      scheduleGoogleCalendarAutoSync(db, config);
      return { ok: true, id: body.id };
    },
  },
];
