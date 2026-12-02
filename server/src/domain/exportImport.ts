import { z } from 'zod';
import type { ExportPayloadV1, ImportDryRunResult } from '@solo-sprints/shared';
import type { DbInstance } from '../db/database.js';
import {
  DEFAULT_SIZE_MINUTES,
  getRawSettings,
  mapColumn,
  mapFocusInterval,
  mapFocusSession,
  mapGoal,
  mapMilestone,
  mapProject,
  mapRitualOccurrence,
  mapRitualTemplate,
  mapSidequest,
  mapSprint,
  mapSprintMembership,
  mapSprintTemplate,
  mapTag,
  mapTaskRelation,
  mapTimeEntry,
  mapWorkItem,
  safeJsonParse,
} from '../db/mappers.js';
import { DomainError } from './errors.js';

const ExportPayloadSchema = z.object({
  schemaVersion: z.literal(1),
  exportedAt: z.string(),
  settings: z.object({
    language: z.enum(['de', 'en']),
    theme: z.enum(['system', 'light', 'dark']),
    textScale: z.enum(['normal', 'large', 'xl']),
    sizeMinutes: z.object({
      XS: z.number().int().positive(),
      S: z.number().int().positive(),
      M: z.number().int().positive(),
      L: z.number().int().positive(),
      XL: z.number().int().positive(),
    }),
    focusBgColor: z.string(),
    uiPrimaryColor: z.string().optional(),
    uiDetailColor: z.string().optional(),
    uiSurfaceColor: z.string().optional(),
    geminiModel: z.string(),
  }),
  projects: z.array(z.any()),
  tags: z.array(z.any()),
  workflowColumns: z.array(z.any()).min(1),
  goals: z.array(z.any()),
  milestones: z.array(z.any()),
  workItems: z.array(z.any()),
  taskRelations: z.array(z.any()),
  sprintTemplates: z.array(z.any()),
  sprints: z.array(z.any()),
  sprintMemberships: z.array(z.any()),
  focusSessions: z.array(z.any()),
  focusIntervals: z.array(z.any()),
  timeEntries: z.array(z.any()),
  ritualTemplates: z.array(z.any()),
  ritualOccurrences: z.array(z.any()),
  sidequests: z.array(z.any()),
});

export function exportWorkspace(db: DbInstance): ExportPayloadV1 {
  const settingsRow = getRawSettings(db);
  const tagLinkRows = db
    .prepare('SELECT workItemId, tagId FROM work_item_tags')
    .all() as Array<{ workItemId: string; tagId: string }>;

  const tagIdsByItem = new Map<string, string[]>();
  for (const r of tagLinkRows) {
    const list = tagIdsByItem.get(r.workItemId) || [];
    list.push(r.tagId);
    tagIdsByItem.set(r.workItemId, list);
  }

  const workItems = (
    db.prepare('SELECT * FROM work_items ORDER BY backlogOrder ASC').all() as Array<
      Record<string, unknown>
    >
  )
    .map(mapWorkItem)
    .map((wi) => ({
      ...wi,
      tagIds: tagIdsByItem.get(wi.id) || [],
    }));

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    settings: {
      language: settingsRow.language === 'en' ? 'en' : 'de',
      theme: (['system', 'light', 'dark'].includes(settingsRow.theme)
        ? settingsRow.theme
        : 'system') as ExportPayloadV1['settings']['theme'],
      textScale: (['normal', 'large', 'xl'].includes(settingsRow.textScale)
        ? settingsRow.textScale
        : 'normal') as ExportPayloadV1['settings']['textScale'],
      sizeMinutes: {
        ...DEFAULT_SIZE_MINUTES,
        ...safeJsonParse(settingsRow.sizeMinutesJson, {}),
      },
      focusBgColor: settingsRow.focusBgColor || '#000000',
      uiPrimaryColor: settingsRow.uiPrimaryColor || '#2563eb',
      uiDetailColor: settingsRow.uiDetailColor || '#06b6d4',
      uiSurfaceColor: settingsRow.uiSurfaceColor || '#0b1120',
      geminiModel: settingsRow.geminiModel || 'gemini-3.8-flash',
    },
    projects: (
      db.prepare('SELECT * FROM projects ORDER BY sortOrder ASC').all() as Array<
        Record<string, unknown>
      >
    ).map(mapProject),
    tags: (
      db.prepare('SELECT * FROM tags ORDER BY name ASC').all() as Array<Record<string, unknown>>
    ).map(mapTag),
    workflowColumns: (
      db.prepare('SELECT * FROM workflow_columns ORDER BY sortOrder ASC').all() as Array<
        Record<string, unknown>
      >
    ).map(mapColumn),
    goals: (db.prepare('SELECT * FROM goals').all() as Array<Record<string, unknown>>).map(mapGoal),
    milestones: (
      db.prepare('SELECT * FROM milestones ORDER BY sortOrder ASC').all() as Array<
        Record<string, unknown>
      >
    ).map(mapMilestone),
    workItems,
    taskRelations: (
      db.prepare('SELECT * FROM task_relations').all() as Array<Record<string, unknown>>
    ).map(mapTaskRelation),
    sprintTemplates: (
      db.prepare('SELECT * FROM sprint_templates').all() as Array<Record<string, unknown>>
    ).map(mapSprintTemplate),
    sprints: (db.prepare('SELECT * FROM sprints').all() as Array<Record<string, unknown>>).map(
      mapSprint
    ),
    sprintMemberships: (
      db.prepare('SELECT * FROM sprint_memberships').all() as Array<Record<string, unknown>>
    ).map(mapSprintMembership),
    focusSessions: (
      db.prepare('SELECT * FROM focus_sessions').all() as Array<Record<string, unknown>>
    ).map(mapFocusSession),
    focusIntervals: (
      db.prepare('SELECT * FROM focus_intervals').all() as Array<Record<string, unknown>>
    ).map(mapFocusInterval),
    timeEntries: (
      db.prepare('SELECT * FROM time_entries').all() as Array<Record<string, unknown>>
    ).map(mapTimeEntry),
    ritualTemplates: (
      db.prepare('SELECT * FROM ritual_templates').all() as Array<Record<string, unknown>>
    ).map(mapRitualTemplate),
    ritualOccurrences: (
      db.prepare('SELECT * FROM ritual_occurrences').all() as Array<Record<string, unknown>>
    ).map(mapRitualOccurrence),
    sidequests: (
      db.prepare('SELECT * FROM sidequests').all() as Array<Record<string, unknown>>
    ).map(mapSidequest),
  };
}

function hasCycleInList(
  relations: Array<{ sourceId: string; targetId: string; type: string }>,
  type: 'blocks' | 'subtask_of'
): boolean {
  const adj = new Map<string, string[]>();
  for (const r of relations) {
    if (r.type !== type) continue;
    const list = adj.get(r.sourceId) || [];
    list.push(r.targetId);
    adj.set(r.sourceId, list);
  }
  const state = new Map<string, 1 | 2>(); // 1 visiting, 2 done
  const visit = (node: string): boolean => {
    const s = state.get(node);
    if (s === 1) return true;
    if (s === 2) return false;
    state.set(node, 1);
    for (const n of adj.get(node) || []) {
      if (visit(n)) return true;
    }
    state.set(node, 2);
    return false;
  };
  for (const key of adj.keys()) {
    if (visit(key)) return true;
  }
  return false;
}

export function validateAndImportWorkspace(
  db: DbInstance,
  rawPayload: unknown,
  options: { dryRun: boolean }
): ImportDryRunResult {
  const parsed = ExportPayloadSchema.safeParse(rawPayload);
  if (!parsed.success) {
    return {
      valid: false,
      dryRun: options.dryRun,
      errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      counts: {
        projects: 0,
        tags: 0,
        workflowColumns: 0,
        goals: 0,
        milestones: 0,
        workItems: 0,
        taskRelations: 0,
        sprintTemplates: 0,
        sprints: 0,
        sprintMemberships: 0,
        focusSessions: 0,
        timeEntries: 0,
        ritualTemplates: 0,
        ritualOccurrences: 0,
        sidequests: 0,
      },
    };
  }

  const data = parsed.data as ExportPayloadV1;
  const rawGoals = data.goals as Array<
    ExportPayloadV1['goals'][number] & { projectId?: string | null }
  >;
  const errors: string[] = [];

  const columnIds = new Set(data.workflowColumns.map((c) => c.id));
  const workItemIds = new Set(data.workItems.map((w) => w.id));
  const sprintIds = new Set(data.sprints.map((s) => s.id));
  const goalIds = new Set(rawGoals.map((g) => g.id));
  const projectIds = new Set(data.projects.map((p) => p.id));

  // Backward compatibility: v1 exports created before schema v4 stored projectId on goals instead of goalId on projects
  const legacyGoalByProjectId = new Map<string, string>();
  for (const g of rawGoals) {
    if (g.projectId && projectIds.has(g.projectId) && !legacyGoalByProjectId.has(g.projectId)) {
      legacyGoalByProjectId.set(g.projectId, g.id);
    }
  }

  for (const p of data.projects) {
    const resolvedGoalId = p.goalId ?? legacyGoalByProjectId.get(p.id) ?? null;
    if (resolvedGoalId && !goalIds.has(resolvedGoalId)) {
      errors.push(`Project "${p.id}" references missing goal "${resolvedGoalId}".`);
    }
  }

  for (const m of data.milestones) {
    if (m.projectId && !projectIds.has(m.projectId)) {
      errors.push(`Milestone "${m.id}" references missing project "${m.projectId}".`);
    } else if (!m.projectId && m.goalId && !goalIds.has(m.goalId)) {
      errors.push(`Milestone "${m.id}" references missing goal "${m.goalId}".`);
    } else if (!m.projectId && !m.goalId) {
      errors.push(`Milestone "${m.id}" has neither projectId nor goalId.`);
    }
  }

  const activeSprints = data.sprints.filter((s) => s.status === 'active');
  if (activeSprints.length > 1) {
    errors.push('Import contains multiple active sprints; only one is allowed.');
  }

  const activeFocus = data.focusSessions.filter(
    (f) => f.status === 'running' || f.status === 'paused'
  );
  if (activeFocus.length > 1) {
    errors.push('Import contains multiple running/paused focus sessions.');
  }

  for (const wi of data.workItems) {
    if (!columnIds.has(wi.columnId)) {
      errors.push(`WorkItem "${wi.id}" references missing column "${wi.columnId}".`);
    }
  }
  for (const rel of data.taskRelations) {
    if (rel.sourceId === rel.targetId) {
      errors.push(`Self-relation detected on "${rel.sourceId}".`);
    }
    if (!workItemIds.has(rel.sourceId) || !workItemIds.has(rel.targetId)) {
      errors.push(`Relation "${rel.id}" references missing workItem.`);
    }
  }
  if (hasCycleInList(data.taskRelations, 'blocks')) {
    errors.push('Import contains a cycle in "blocks" relations.');
  }
  if (hasCycleInList(data.taskRelations, 'subtask_of')) {
    errors.push('Import contains a cycle in "subtask_of" relations.');
  }
  for (const mem of data.sprintMemberships) {
    if (!sprintIds.has(mem.sprintId) || !workItemIds.has(mem.workItemId)) {
      errors.push(`SprintMembership "${mem.id}" references missing sprint or workItem.`);
    }
  }

  const counts: ImportDryRunResult['counts'] = {
    projects: data.projects.length,
    tags: data.tags.length,
    workflowColumns: data.workflowColumns.length,
    goals: data.goals.length,
    milestones: data.milestones.length,
    workItems: data.workItems.length,
    taskRelations: data.taskRelations.length,
    sprintTemplates: data.sprintTemplates.length,
    sprints: data.sprints.length,
    sprintMemberships: data.sprintMemberships.length,
    focusSessions: data.focusSessions.length,
    timeEntries: data.timeEntries.length,
    ritualTemplates: data.ritualTemplates.length,
    ritualOccurrences: data.ritualOccurrences.length,
    sidequests: data.sidequests.length,
  };

  if (options.dryRun || errors.length > 0) {
    if (!options.dryRun && errors.length > 0) {
      throw new DomainError(400, 'IMPORT_VALIDATION_FAILED', errors.join(' | '), { errors });
    }
    return {
      valid: errors.length === 0,
      dryRun: options.dryRun,
      errors,
      counts,
    };
  }

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.exec(`
      DELETE FROM time_entries;
      DELETE FROM focus_intervals;
      DELETE FROM focus_sessions;
      DELETE FROM sprint_memberships;
      DELETE FROM ritual_occurrences;
      DELETE FROM sidequests;
      DELETE FROM task_relations;
      DELETE FROM work_item_tags;
      DELETE FROM work_items;
      DELETE FROM sprints;
      DELETE FROM milestones;
      DELETE FROM projects;
      DELETE FROM goals;
      DELETE FROM tags;
      DELETE FROM workflow_columns;
      DELETE FROM sprint_templates;
      DELETE FROM ritual_templates;
    `);

    db.prepare(
      `UPDATE workspace_settings
       SET language = ?, theme = ?, textScale = ?, sizeMinutesJson = ?,
           focusBgColor = ?, uiPrimaryColor = ?, uiDetailColor = ?, uiSurfaceColor = ?,
           geminiModel = ?, updatedAt = ?
       WHERE id = 1`
    ).run(
      data.settings.language,
      data.settings.theme,
      data.settings.textScale,
      JSON.stringify(data.settings.sizeMinutes),
      data.settings.focusBgColor,
      data.settings.uiPrimaryColor || '#2563eb',
      data.settings.uiDetailColor || '#06b6d4',
      data.settings.uiSurfaceColor || '#0b1120',
      data.settings.geminiModel,
      now
    );

    const insGoal = db.prepare(
      `INSERT INTO goals (id, title, description, projectId, targetDate, status, createdAt, updatedAt)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?)`
    );
    for (const g of rawGoals) {
      insGoal.run(
        g.id,
        g.title,
        g.description ?? null,
        g.targetDate ?? null,
        g.status || 'active',
        g.createdAt || now,
        g.updatedAt || now
      );
    }

    const insProj = db.prepare(
      `INSERT INTO projects (id, goalId, name, description, color, icon, archived, sortOrder, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const p of data.projects) {
      const resolvedGoalId = p.goalId ?? legacyGoalByProjectId.get(p.id) ?? null;
      insProj.run(
        p.id,
        resolvedGoalId,
        p.name,
        p.description ?? null,
        p.color || '#3b82f6',
        p.icon ?? null,
        p.archived ? 1 : 0,
        p.sortOrder ?? 0,
        p.createdAt || now,
        p.updatedAt || now
      );
    }

    const insTag = db.prepare(
      'INSERT INTO tags (id, name, color, createdAt) VALUES (?, ?, ?, ?)'
    );
    for (const t of data.tags) {
      insTag.run(t.id, t.name, t.color || '#64748b', t.createdAt || now);
    }

    const insCol = db.prepare(
      `INSERT INTO workflow_columns (id, name, category, color, sortOrder, wipLimit, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const c of data.workflowColumns) {
      insCol.run(
        c.id,
        c.name,
        c.category,
        c.color || '#64748b',
        c.sortOrder ?? 0,
        c.wipLimit ?? null,
        c.createdAt || now,
        c.updatedAt || now
      );
    }

    const insMs = db.prepare(
      `INSERT INTO milestones (id, goalId, projectId, title, description, targetDate, completedAt, sortOrder, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const m of data.milestones) {
      const resolvedProjectId = m.projectId || null;
      const resolvedGoalId = resolvedProjectId ? null : (m.goalId || null);
      insMs.run(
        m.id,
        resolvedGoalId,
        resolvedProjectId,
        m.title,
        m.description ?? null,
        m.targetDate ?? null,
        m.completedAt ?? null,
        m.sortOrder ?? 0,
        m.createdAt || now,
        m.updatedAt || now
      );
    }

    const insWi = db.prepare(
      `INSERT INTO work_items (
        id, title, description, acceptanceCriteria, projectId, columnId, size, complexity,
        remainingMinutes, dueDate, externalDependency, externalDependencyDate,
        needsRefinement, pinnedForToday, milestoneId, backlogOrder, columnOrder, archived, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insWiTag = db.prepare(
      'INSERT OR IGNORE INTO work_item_tags (workItemId, tagId) VALUES (?, ?)'
    );
    for (const wi of data.workItems) {
      insWi.run(
        wi.id,
        wi.title,
        wi.description ?? null,
        wi.acceptanceCriteria ?? null,
        wi.projectId ?? null,
        wi.columnId,
        wi.size ?? null,
        wi.complexity ?? null,
        wi.remainingMinutes ?? null,
        wi.dueDate ?? null,
        wi.externalDependency ?? null,
        wi.externalDependencyDate ?? null,
        wi.needsRefinement ? 1 : 0,
        wi.pinnedForToday ? 1 : 0,
        wi.milestoneId ?? null,
        wi.backlogOrder ?? 0,
        wi.columnOrder ?? 0,
        wi.archived ? 1 : 0,
        wi.createdAt || now,
        wi.updatedAt || now
      );
      if (Array.isArray(wi.tagIds)) {
        for (const tagId of wi.tagIds) {
          insWiTag.run(wi.id, tagId);
        }
      }
    }

    const insRel = db.prepare(
      'INSERT INTO task_relations (id, sourceId, targetId, type, createdAt) VALUES (?, ?, ?, ?, ?)'
    );
    for (const r of data.taskRelations) {
      insRel.run(r.id, r.sourceId, r.targetId, r.type, r.createdAt || now);
    }

    const insStpl = db.prepare(
      `INSERT INTO sprint_templates (id, name, durationDays, budgetMinutes, bufferMinutes, ritualTemplateIdsJson, isDefault, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const st of data.sprintTemplates) {
      insStpl.run(
        st.id,
        st.name,
        st.durationDays,
        st.budgetMinutes,
        st.bufferMinutes,
        JSON.stringify(st.ritualTemplateIds || []),
        st.isDefault ? 1 : 0,
        st.createdAt || now,
        st.updatedAt || now
      );
    }

    const insSp = db.prepare(
      `INSERT INTO sprints (
        id, name, goal, status, templateId, startDate, endDate, budgetMinutes, bufferMinutes,
        completedAt, reviewNote, goalAchieved, completionIdempotencyKey, summarySnapshotJson, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const s of data.sprints) {
      insSp.run(
        s.id,
        s.name,
        s.goal || '',
        s.status,
        s.templateId ?? null,
        s.startDate,
        s.endDate,
        s.budgetMinutes,
        s.bufferMinutes,
        s.completedAt ?? null,
        s.reviewNote ?? null,
        s.goalAchieved === null || s.goalAchieved === undefined ? null : s.goalAchieved ? 1 : 0,
        s.completionIdempotencyKey ?? null,
        s.summarySnapshot ? JSON.stringify(s.summarySnapshot) : null,
        s.createdAt || now,
        s.updatedAt || now
      );
    }

    const insMem = db.prepare(
      `INSERT INTO sprint_memberships (
        id, sprintId, workItemId, addedAt, addedType, plannedMinutesSnapshot, carriedOverFromSprintId,
        finalColumnId, finalColumnName, finalColumnCategory, finalDisposition, finalRemainingMinutes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const m of data.sprintMemberships) {
      insMem.run(
        m.id,
        m.sprintId,
        m.workItemId,
        m.addedAt || now,
        m.addedType,
        m.plannedMinutesSnapshot ?? null,
        m.carriedOverFromSprintId ?? null,
        m.finalColumnId ?? null,
        m.finalColumnName ?? null,
        m.finalColumnCategory ?? null,
        m.finalDisposition ?? null,
        m.finalRemainingMinutes ?? null
      );
    }

    const insFs = db.prepare(
      `INSERT INTO focus_sessions (
        id, workItemId, sprintId, status, budgetMinutes, startedAt, endedAt, finishIdempotencyKey, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const fs of data.focusSessions) {
      insFs.run(
        fs.id,
        fs.workItemId,
        fs.sprintId ?? null,
        fs.status,
        fs.budgetMinutes ?? null,
        fs.startedAt,
        fs.endedAt ?? null,
        fs.finishIdempotencyKey ?? null,
        fs.createdAt || now,
        fs.updatedAt || now
      );
    }

    const insFi = db.prepare(
      'INSERT INTO focus_intervals (id, sessionId, startedAt, endedAt) VALUES (?, ?, ?, ?)'
    );
    for (const fi of data.focusIntervals) {
      insFi.run(fi.id, fi.sessionId, fi.startedAt, fi.endedAt ?? null);
    }

    const insTe = db.prepare(
      `INSERT INTO time_entries (
        id, workItemId, sprintId, focusSessionId, durationSeconds, source, note, loggedAt, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const te of data.timeEntries) {
      insTe.run(
        te.id,
        te.workItemId,
        te.sprintId ?? null,
        te.focusSessionId ?? null,
        te.durationSeconds,
        te.source,
        te.note ?? null,
        te.loggedAt,
        te.createdAt || now,
        te.updatedAt || now
      );
    }

    const insRtpl = db.prepare(
      `INSERT INTO ritual_templates (id, type, name, defaultDurationMinutes, recurrenceJson, questionsJson, isDefault, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const rt of data.ritualTemplates) {
      insRtpl.run(
        rt.id,
        rt.type,
        rt.name,
        rt.defaultDurationMinutes,
        rt.recurrence ? JSON.stringify(rt.recurrence) : null,
        JSON.stringify(rt.questions || []),
        rt.isDefault ? 1 : 0,
        rt.createdAt || now,
        rt.updatedAt || now
      );
    }

    const insRocc = db.prepare(
      `INSERT INTO ritual_occurrences (
        id, templateId, type, title, sprintId, scheduledAt, durationMinutes, recurrenceJson,
        status, startedAt, completedAt, questionsSnapshotJson, answersSnapshotJson, linkedWorkItemIdsJson,
        notes, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const ro of data.ritualOccurrences) {
      insRocc.run(
        ro.id,
        ro.templateId ?? null,
        ro.type,
        ro.title,
        ro.sprintId ?? null,
        ro.scheduledAt,
        ro.durationMinutes,
        ro.recurrence ? JSON.stringify(ro.recurrence) : null,
        ro.status,
        ro.startedAt ?? null,
        ro.completedAt ?? null,
        JSON.stringify(ro.questionsSnapshot || []),
        JSON.stringify(ro.answersSnapshot || []),
        JSON.stringify(ro.linkedWorkItemIds || []),
        ro.notes ?? null,
        ro.createdAt || now,
        ro.updatedAt || now
      );
    }

    const insSq = db.prepare(
      `INSERT INTO sidequests (
        id, title, notes, dueAt, reminderAt, recurrenceJson, status, completedAt, convertedWorkItemId, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const sq of data.sidequests) {
      insSq.run(
        sq.id,
        sq.title,
        sq.notes ?? null,
        sq.dueAt ?? null,
        sq.reminderAt ?? null,
        sq.recurrence ? JSON.stringify(sq.recurrence) : null,
        sq.status,
        sq.completedAt ?? null,
        sq.convertedWorkItemId ?? null,
        sq.createdAt || now,
        sq.updatedAt || now
      );
    }
  });

  tx();

  return {
    valid: true,
    dryRun: false,
    errors: [],
    counts,
  };
}
