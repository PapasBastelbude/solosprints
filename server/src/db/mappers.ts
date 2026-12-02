import type {
  ColumnCategory,
  FinalDisposition,
  FocusInterval,
  FocusSession,
  FocusSessionStatus,
  Goal,
  Language,
  MembershipAddedType,
  Milestone,
  Project,
  RecurrenceRule,
  RelationType,
  RitualAnswer,
  RitualOccurrence,
  RitualQuestion,
  RitualStatus,
  RitualTemplate,
  RitualType,
  Sidequest,
  SidequestStatus,
  SizeMinutesMap,
  Sprint,
  SprintMembership,
  SprintStatus,
  SprintSummarySnapshot,
  SprintTemplate,
  Tag,
  TaskComplexity,
  TaskRelation,
  TaskSize,
  TextScale,
  ThemePreference,
  TimeEntry,
  TimeEntrySource,
  WorkflowColumn,
  WorkItem,
  WorkItemEnriched,
  WorkspaceSettings,
} from '@solo-sprints/shared';
import type { DbInstance } from './database.js';

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function maskSecret(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export const DEFAULT_SIZE_MINUTES: SizeMinutesMap = {
  XS: 15,
  S: 30,
  M: 60,
  L: 120,
  XL: 240,
};

export interface RawSettingsRow {
  id: number;
  language: string;
  theme: string;
  textScale: string;
  sizeMinutesJson: string;
  focusBgColor: string;
  uiPrimaryColor?: string | null;
  uiDetailColor?: string | null;
  uiSurfaceColor?: string | null;
  geminiApiKey: string | null;
  geminiModel: string;
  calendarFeedToken: string;
  apiToken: string;
  googleClientId: string | null;
  googleClientSecret: string | null;
  googleRefreshToken: string | null;
  googleConnectedEmail: string | null;
  googleCalendarId?: string | null;
  googleCalendarName?: string | null;
  googleCalendarAutoSync?: number | null;
  googleSyncIncludeTasks?: number | null;
  googleLastSyncAt?: string | null;
  googleLastSyncError?: string | null;
  updatedAt: string;
}

export function getRawSettings(db: DbInstance): RawSettingsRow {
  return db.prepare('SELECT * FROM workspace_settings WHERE id = 1').get() as RawSettingsRow;
}

export function mapSettings(
  row: RawSettingsRow,
  envGeminiKey?: string | null,
  envGoogleClientId?: string | null,
  envGoogleClientSecret?: string | null,
  syncedEventCount = 0
): WorkspaceSettings {
  const effectiveGemini = row.geminiApiKey || envGeminiKey || null;
  const effectiveClientId = row.googleClientId || envGoogleClientId || null;
  const effectiveClientSecret = row.googleClientSecret || envGoogleClientSecret || null;
  return {
    language: (row.language === 'en' ? 'en' : 'de') as Language,
    theme: (['system', 'light', 'dark'].includes(row.theme) ? row.theme : 'system') as ThemePreference,
    textScale: (['normal', 'large', 'xl'].includes(row.textScale) ? row.textScale : 'normal') as TextScale,
    sizeMinutes: {
      ...DEFAULT_SIZE_MINUTES,
      ...safeJsonParse<Partial<SizeMinutesMap>>(row.sizeMinutesJson, {}),
    },
    focusBgColor: row.focusBgColor || '#000000',
    uiPrimaryColor: row.uiPrimaryColor || '#2563eb',
    uiDetailColor: row.uiDetailColor || '#06b6d4',
    uiSurfaceColor: row.uiSurfaceColor || '#0b1120',
    geminiModel: row.geminiModel || 'gemini-3.8-flash',
    hasGeminiApiKey: Boolean(effectiveGemini),
    geminiApiKeyMasked: maskSecret(effectiveGemini),
    calendarFeedToken: row.calendarFeedToken,
    apiToken: row.apiToken,
    hasGoogleOAuthConfig: Boolean(effectiveClientId && effectiveClientSecret),
    googleClientIdMasked: maskSecret(effectiveClientId),
    googleConnectedEmail: row.googleConnectedEmail || null,
    googleCalendarId: row.googleCalendarId || null,
    googleCalendarName: row.googleCalendarName || null,
    googleCalendarAutoSync:
      row.googleCalendarAutoSync === undefined || row.googleCalendarAutoSync === null
        ? true
        : Boolean(row.googleCalendarAutoSync),
    googleSyncIncludeTasks:
      row.googleSyncIncludeTasks === undefined || row.googleSyncIncludeTasks === null
        ? true
        : Boolean(row.googleSyncIncludeTasks),
    googleLastSyncAt: row.googleLastSyncAt || null,
    googleLastSyncError: row.googleLastSyncError || null,
    googleSyncedEventCount: syncedEventCount,
    updatedAt: row.updatedAt,
  };
}

export function mapProject(row: Record<string, unknown>): Project {
  return {
    id: String(row.id),
    goalId: row.goalId != null ? String(row.goalId) : null,
    name: String(row.name),
    description: row.description != null ? String(row.description) : null,
    color: String(row.color),
    icon: row.icon != null ? String(row.icon) : null,
    archived: Boolean(row.archived),
    sortOrder: Number(row.sortOrder),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function mapTag(row: Record<string, unknown>): Tag {
  return {
    id: String(row.id),
    name: String(row.name),
    color: String(row.color),
    createdAt: String(row.createdAt),
  };
}

export function mapColumn(row: Record<string, unknown>): WorkflowColumn {
  return {
    id: String(row.id),
    name: String(row.name),
    category: row.category as ColumnCategory,
    color: String(row.color),
    sortOrder: Number(row.sortOrder),
    wipLimit: row.wipLimit != null ? Number(row.wipLimit) : null,
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function mapGoal(row: Record<string, unknown>): Goal {
  return {
    id: String(row.id),
    title: String(row.title),
    description: row.description != null ? String(row.description) : null,
    targetDate: row.targetDate != null ? String(row.targetDate) : null,
    status: row.status as Goal['status'],
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function mapMilestone(row: Record<string, unknown>): Milestone {
  return {
    id: String(row.id),
    goalId: row.goalId != null ? String(row.goalId) : null,
    projectId: row.projectId != null ? String(row.projectId) : null,
    title: String(row.title),
    description: row.description != null ? String(row.description) : null,
    targetDate: row.targetDate != null ? String(row.targetDate) : null,
    completedAt: row.completedAt != null ? String(row.completedAt) : null,
    sortOrder: Number(row.sortOrder),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function mapWorkItem(row: Record<string, unknown>): WorkItem {
  return {
    id: String(row.id),
    title: String(row.title),
    description: row.description != null ? String(row.description) : null,
    acceptanceCriteria: row.acceptanceCriteria != null ? String(row.acceptanceCriteria) : null,
    projectId: row.projectId != null ? String(row.projectId) : null,
    columnId: String(row.columnId),
    size: row.size != null ? (row.size as TaskSize) : null,
    complexity: row.complexity != null ? (row.complexity as TaskComplexity) : null,
    remainingMinutes: row.remainingMinutes != null ? Number(row.remainingMinutes) : null,
    dueDate: row.dueDate != null ? String(row.dueDate) : null,
    externalDependency: row.externalDependency != null ? String(row.externalDependency) : null,
    externalDependencyDate:
      row.externalDependencyDate != null ? String(row.externalDependencyDate) : null,
    needsRefinement: Boolean(row.needsRefinement),
    pinnedForToday: Boolean(row.pinnedForToday),
    milestoneId: row.milestoneId != null ? String(row.milestoneId) : null,
    backlogOrder: Number(row.backlogOrder),
    columnOrder: Number(row.columnOrder),
    archived: Boolean(row.archived),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function mapTaskRelation(row: Record<string, unknown>): TaskRelation {
  return {
    id: String(row.id),
    sourceId: String(row.sourceId),
    targetId: String(row.targetId),
    type: row.type as RelationType,
    createdAt: String(row.createdAt),
  };
}

export function mapSprintTemplate(row: Record<string, unknown>): SprintTemplate {
  return {
    id: String(row.id),
    name: String(row.name),
    durationDays: Number(row.durationDays),
    budgetMinutes: Number(row.budgetMinutes),
    bufferMinutes: Number(row.bufferMinutes),
    ritualTemplateIds: safeJsonParse<string[]>(String(row.ritualTemplateIdsJson || '[]'), []),
    isDefault: Boolean(row.isDefault),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function mapSprint(row: Record<string, unknown>): Sprint {
  return {
    id: String(row.id),
    name: String(row.name),
    goal: String(row.goal || ''),
    status: row.status as SprintStatus,
    templateId: row.templateId != null ? String(row.templateId) : null,
    startDate: String(row.startDate),
    endDate: String(row.endDate),
    budgetMinutes: Number(row.budgetMinutes),
    bufferMinutes: Number(row.bufferMinutes),
    completedAt: row.completedAt != null ? String(row.completedAt) : null,
    reviewNote: row.reviewNote != null ? String(row.reviewNote) : null,
    goalAchieved: row.goalAchieved != null ? Boolean(row.goalAchieved) : null,
    completionIdempotencyKey:
      row.completionIdempotencyKey != null ? String(row.completionIdempotencyKey) : null,
    summarySnapshot: row.summarySnapshotJson
      ? safeJsonParse<SprintSummarySnapshot | null>(String(row.summarySnapshotJson), null)
      : null,
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function mapSprintMembership(row: Record<string, unknown>): SprintMembership {
  return {
    id: String(row.id),
    sprintId: String(row.sprintId),
    workItemId: String(row.workItemId),
    addedAt: String(row.addedAt),
    addedType: row.addedType as MembershipAddedType,
    plannedMinutesSnapshot:
      row.plannedMinutesSnapshot != null ? Number(row.plannedMinutesSnapshot) : null,
    carriedOverFromSprintId:
      row.carriedOverFromSprintId != null ? String(row.carriedOverFromSprintId) : null,
    finalColumnId: row.finalColumnId != null ? String(row.finalColumnId) : null,
    finalColumnName: row.finalColumnName != null ? String(row.finalColumnName) : null,
    finalColumnCategory:
      row.finalColumnCategory != null ? (row.finalColumnCategory as ColumnCategory) : null,
    finalDisposition:
      row.finalDisposition != null ? (row.finalDisposition as FinalDisposition) : null,
    finalRemainingMinutes:
      row.finalRemainingMinutes != null ? Number(row.finalRemainingMinutes) : null,
  };
}

export function mapFocusSession(row: Record<string, unknown>): FocusSession {
  return {
    id: String(row.id),
    workItemId: String(row.workItemId),
    sprintId: row.sprintId != null ? String(row.sprintId) : null,
    status: row.status as FocusSessionStatus,
    budgetMinutes: row.budgetMinutes != null ? Number(row.budgetMinutes) : null,
    startedAt: String(row.startedAt),
    endedAt: row.endedAt != null ? String(row.endedAt) : null,
    finishIdempotencyKey:
      row.finishIdempotencyKey != null ? String(row.finishIdempotencyKey) : null,
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function mapFocusInterval(row: Record<string, unknown>): FocusInterval {
  return {
    id: String(row.id),
    sessionId: String(row.sessionId),
    startedAt: String(row.startedAt),
    endedAt: row.endedAt != null ? String(row.endedAt) : null,
  };
}

export function mapTimeEntry(row: Record<string, unknown>): TimeEntry {
  return {
    id: String(row.id),
    workItemId: String(row.workItemId),
    sprintId: row.sprintId != null ? String(row.sprintId) : null,
    focusSessionId: row.focusSessionId != null ? String(row.focusSessionId) : null,
    durationSeconds: Number(row.durationSeconds),
    source: row.source as TimeEntrySource,
    note: row.note != null ? String(row.note) : null,
    loggedAt: String(row.loggedAt),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function mapRitualTemplate(row: Record<string, unknown>): RitualTemplate {
  return {
    id: String(row.id),
    type: row.type as RitualType,
    name: String(row.name),
    defaultDurationMinutes: Number(row.defaultDurationMinutes),
    recurrence: safeJsonParse<RecurrenceRule | null>(
      row.recurrenceJson ? String(row.recurrenceJson) : null,
      null
    ),
    questions: safeJsonParse<RitualQuestion[]>(String(row.questionsJson || '[]'), []),
    isDefault: Boolean(row.isDefault),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function mapRitualOccurrence(row: Record<string, unknown>): RitualOccurrence {
  return {
    id: String(row.id),
    templateId: row.templateId != null ? String(row.templateId) : null,
    type: row.type as RitualType,
    title: String(row.title),
    sprintId: row.sprintId != null ? String(row.sprintId) : null,
    scheduledAt: String(row.scheduledAt),
    durationMinutes: Number(row.durationMinutes),
    recurrence: safeJsonParse<RecurrenceRule | null>(
      row.recurrenceJson ? String(row.recurrenceJson) : null,
      null
    ),
    status: row.status as RitualStatus,
    startedAt: row.startedAt != null ? String(row.startedAt) : null,
    completedAt: row.completedAt != null ? String(row.completedAt) : null,
    questionsSnapshot: safeJsonParse<RitualQuestion[]>(
      String(row.questionsSnapshotJson || '[]'),
      []
    ),
    answersSnapshot: safeJsonParse<RitualAnswer[]>(String(row.answersSnapshotJson || '[]'), []),
    linkedWorkItemIds: safeJsonParse<string[]>(String(row.linkedWorkItemIdsJson || '[]'), []),
    notes: row.notes != null ? String(row.notes) : null,
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function mapSidequest(row: Record<string, unknown>): Sidequest {
  return {
    id: String(row.id),
    title: String(row.title),
    notes: row.notes != null ? String(row.notes) : null,
    dueAt: row.dueAt != null ? String(row.dueAt) : null,
    reminderAt: row.reminderAt != null ? String(row.reminderAt) : null,
    recurrence: safeJsonParse<RecurrenceRule | null>(
      row.recurrenceJson ? String(row.recurrenceJson) : null,
      null
    ),
    status: row.status as SidequestStatus,
    completedAt: row.completedAt != null ? String(row.completedAt) : null,
    convertedWorkItemId:
      row.convertedWorkItemId != null ? String(row.convertedWorkItemId) : null,
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function computeEffectiveMinutes(
  item: Pick<WorkItem, 'remainingMinutes' | 'size'>,
  sizeMinutes: SizeMinutesMap
): number | null {
  if (item.remainingMinutes !== null && item.remainingMinutes !== undefined) {
    return item.remainingMinutes;
  }
  if (item.size && sizeMinutes[item.size] !== undefined) {
    return sizeMinutes[item.size];
  }
  return null;
}

export function enrichWorkItems(db: DbInstance, items: WorkItem[]): WorkItemEnriched[] {
  if (items.length === 0) return [];

  const settings = getRawSettings(db);
  const sizeMinutes: SizeMinutesMap = {
    ...DEFAULT_SIZE_MINUTES,
    ...safeJsonParse<Partial<SizeMinutesMap>>(settings?.sizeMinutesJson, {}),
  };

  const tagRows = db
    .prepare(
      `SELECT wit.workItemId, t.id, t.name, t.color, t.createdAt
       FROM work_item_tags wit
       JOIN tags t ON t.id = wit.tagId`
    )
    .all() as Array<Record<string, unknown>>;

  const tagsByItem = new Map<string, Tag[]>();
  for (const r of tagRows) {
    const itemId = String(r.workItemId);
    const list = tagsByItem.get(itemId) || [];
    list.push(mapTag(r));
    tagsByItem.set(itemId, list);
  }

  const timeRows = db
    .prepare('SELECT workItemId, COALESCE(SUM(durationSeconds), 0) as totalSeconds FROM time_entries GROUP BY workItemId')
    .all() as Array<{ workItemId: string; totalSeconds: number }>;
  const timeByItem = new Map(timeRows.map((r) => [r.workItemId, Number(r.totalSeconds)]));

  const activeSprint = db
    .prepare("SELECT id FROM sprints WHERE status = 'active' LIMIT 1")
    .get() as { id: string } | undefined;

  const membershipsByItem = new Map<string, SprintMembership>();
  if (activeSprint) {
    const memRows = db
      .prepare('SELECT * FROM sprint_memberships WHERE sprintId = ?')
      .all(activeSprint.id) as Array<Record<string, unknown>>;
    for (const r of memRows) {
      const m = mapSprintMembership(r);
      membershipsByItem.set(m.workItemId, m);
    }
  }

  // Active internal blockers: sourceId blocks targetId where source's column category != 'done'
  const blockerRows = db
    .prepare(
      `SELECT tr.targetId as blockedItemId, wc.category as blockerCategory
       FROM task_relations tr
       JOIN work_items wi ON wi.id = tr.sourceId
       JOIN workflow_columns wc ON wc.id = wi.columnId
       WHERE tr.type = 'blocks' AND wi.archived = 0`
    )
    .all() as Array<{ blockedItemId: string; blockerCategory: ColumnCategory }>;

  const activeBlockersByItem = new Map<string, number>();
  for (const r of blockerRows) {
    if (r.blockerCategory !== 'done') {
      activeBlockersByItem.set(
        r.blockedItemId,
        (activeBlockersByItem.get(r.blockedItemId) || 0) + 1
      );
    }
  }

  return items.map((item) => {
    const membership = membershipsByItem.get(item.id) || null;
    const blockerCount = activeBlockersByItem.get(item.id) || 0;
    return {
      ...item,
      tags: tagsByItem.get(item.id) || [],
      effectiveMinutes: computeEffectiveMinutes(item, sizeMinutes),
      totalLoggedSeconds: timeByItem.get(item.id) || 0,
      activeSprintId: membership ? membership.sprintId : null,
      activeSprintMembership: membership,
      hasActiveBlocker: blockerCount > 0,
      blockerCount,
    };
  });
}
