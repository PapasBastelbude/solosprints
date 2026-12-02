import type {
  CompleteSprintPayload,
  CompleteSprintResult,
  ExportPayloadV1,
  FocusSessionDetail,
  Goal,
  GoalWithMilestones,
  GoogleCalendarSyncResult,
  ImportDryRunResult,
  Milestone,
  MilestoneWithProgress,
  PlanningProposal,
  Project,
  PruneRitualsPayload,
  PruneRitualsResult,
  PruneSidequestsPayload,
  PruneSidequestsResult,
  PruneSprintsPayload,
  PruneSprintsResult,
  RecurrenceRule,
  RitualAnswer,
  RitualOccurrence,
  RitualQuestion,
  RitualTemplate,
  RitualType,
  Sidequest,
  SplitWorkItemPayload,
  SplitWorkItemResult,
  Sprint,
  SprintCompletionPreview,
  SprintSummarySnapshot,
  SprintTemplate,
  SprintWithDetails,
  Tag,
  TaskRelation,
  TimeEntry,
  WorkflowColumn,
  WorkItem,
  WorkItemDetail,
  WorkItemEnriched,
  WorkspaceSettings,
  WorkspaceSettingsUpdate,
} from '@solo-sprints/shared';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
    ...init,
  });

  if (!res.ok) {
    let payload: { error?: string; message?: string; details?: unknown } = {};
    try {
      payload = (await res.json()) as typeof payload;
    } catch {
      payload = { message: res.statusText };
    }
    throw new ApiError(
      res.status,
      payload.error || 'REQUEST_FAILED',
      payload.message || res.statusText,
      payload.details
    );
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  // Auth
  authStatus: () =>
    request<{ passwordRequired: boolean; authenticated: boolean }>('/api/v1/auth/status'),
  login: (password: string) =>
    request<{ ok: boolean; authenticated: boolean }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  logout: () => request<{ ok: boolean }>('/api/v1/auth/logout', { method: 'POST' }),

  // Settings & Workspace
  getSettings: () => request<WorkspaceSettings>('/api/v1/workspace/settings'),
  updateSettings: (patch: WorkspaceSettingsUpdate) =>
    request<WorkspaceSettings>('/api/v1/workspace/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  testGemini: (apiKey?: string, model?: string) =>
    request<{ ok: boolean; message: string }>('/api/v1/workspace/settings/test-gemini', {
      method: 'POST',
      body: JSON.stringify({ apiKey, model }),
    }),
  listGeminiModels: (apiKey?: string) =>
    request<{ ok: boolean; models: Array<{ id: string; displayName: string }>; message?: string }>(
      '/api/v1/workspace/settings/gemini-models',
      {
        method: 'POST',
        body: JSON.stringify({ apiKey }),
      }
    ),

  // Projects
  getProjects: (includeArchived = false) =>
    request<Project[]>(`/api/v1/workspace/projects?includeArchived=${includeArchived}`),
  createProject: (data: {
    name: string;
    description?: string | null;
    color?: string;
    goalId?: string | null;
  }) =>
    request<Project>('/api/v1/workspace/projects', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateProject: (id: string, patch: Partial<Project>) =>
    request<Project>(`/api/v1/workspace/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/workspace/projects/${id}`, { method: 'DELETE' }),

  // Tags
  getTags: () => request<Tag[]>('/api/v1/workspace/tags'),
  createTag: (data: { name: string; color?: string }) =>
    request<Tag>('/api/v1/workspace/tags', { method: 'POST', body: JSON.stringify(data) }),
  deleteTag: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/workspace/tags/${id}`, { method: 'DELETE' }),

  // Workflow Columns
  getColumns: () => request<WorkflowColumn[]>('/api/v1/workspace/columns'),
  createColumn: (data: {
    name: string;
    category: WorkflowColumn['category'];
    color?: string;
    wipLimit?: number | null;
  }) =>
    request<WorkflowColumn>('/api/v1/workspace/columns', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateColumn: (id: string, patch: Partial<WorkflowColumn>) =>
    request<WorkflowColumn>(`/api/v1/workspace/columns/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  reorderColumns: (orderedIds: string[]) =>
    request<WorkflowColumn[]>('/api/v1/workspace/columns/reorder', {
      method: 'POST',
      body: JSON.stringify({ orderedIds }),
    }),
  deleteColumn: (id: string, targetColumnId?: string) =>
    request<{ ok: boolean; migratedTasks: number }>(`/api/v1/workspace/columns/${id}`, {
      method: 'DELETE',
      body: JSON.stringify({ targetColumnId }),
    }),

  // Goals & Milestones
  getGoals: () => request<GoalWithMilestones[]>('/api/v1/goals'),
  getMilestones: () => request<MilestoneWithProgress[]>('/api/v1/goals/milestones'),
  createGoal: (data: {
    title: string;
    description?: string | null;
    targetDate?: string | null;
  }) => request<Goal>('/api/v1/goals', { method: 'POST', body: JSON.stringify(data) }),
  updateGoal: (id: string, patch: Partial<Goal>) =>
    request<Goal>(`/api/v1/goals/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteGoal: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/goals/${id}`, { method: 'DELETE' }),
  createMilestone: (
    goalId: string,
    data: { title: string; description?: string | null; targetDate?: string | null }
  ) =>
    request<Milestone>(`/api/v1/goals/${goalId}/milestones`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  createFlexibleMilestone: (data: {
    goalId?: string | null;
    projectId?: string | null;
    title: string;
    description?: string | null;
    targetDate?: string | null;
  }) =>
    request<Milestone>('/api/v1/goals/milestones', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateMilestone: (id: string, patch: Partial<Milestone>) =>
    request<Milestone>(`/api/v1/goals/milestones/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteMilestone: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/goals/milestones/${id}`, { method: 'DELETE' }),

  // Work Items
  getWorkItems: (params?: {
    projectId?: string;
    milestoneId?: string;
    tagId?: string;
    inboxOnly?: boolean;
    backlogOnly?: boolean;
    needsRefinement?: boolean;
    pinnedForToday?: boolean;
    includeDone?: boolean;
    search?: string;
  }) => {
    const q = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== '') q.set(k, String(v));
      });
    }
    const qs = q.toString();
    return request<WorkItemEnriched[]>(`/api/v1/work-items${qs ? `?${qs}` : ''}`);
  },
  quickCapture: (data: {
    title: string;
    projectId?: string | null;
    milestoneId?: string | null;
    needsRefinement?: boolean;
    pinnedForToday?: boolean;
  }) =>
    request<WorkItemDetail>('/api/v1/work-items/quick-capture', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  createWorkItem: (
    data: Partial<WorkItem> & { title: string; tagIds?: string[] }
  ) =>
    request<WorkItemDetail>('/api/v1/work-items', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getWorkItemDetail: (id: string) => request<WorkItemDetail>(`/api/v1/work-items/${id}`),
  updateWorkItem: (id: string, patch: Partial<WorkItem> & { tagIds?: string[] }) =>
    request<WorkItemDetail>(`/api/v1/work-items/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  moveWorkItem: (id: string, columnId: string, columnOrder?: number) =>
    request<WorkItemDetail>(`/api/v1/work-items/${id}/move`, {
      method: 'PATCH',
      body: JSON.stringify({ columnId, columnOrder }),
    }),
  reorderBacklog: (orderedIds: string[]) =>
    request<{ ok: boolean }>('/api/v1/work-items/reorder-backlog', {
      method: 'POST',
      body: JSON.stringify({ orderedIds }),
    }),
  deleteWorkItem: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/work-items/${id}`, { method: 'DELETE' }),
  splitWorkItem: (id: string, data: SplitWorkItemPayload) =>
    request<SplitWorkItemResult>(`/api/v1/work-items/${id}/split`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  addRelation: (sourceId: string, targetId: string, type: TaskRelation['type']) =>
    request<TaskRelation>(`/api/v1/work-items/${sourceId}/relations`, {
      method: 'POST',
      body: JSON.stringify({ targetId, type }),
    }),
  deleteRelation: (relationId: string) =>
    request<{ ok: boolean }>(`/api/v1/work-items/relations/${relationId}`, {
      method: 'DELETE',
    }),
  addManualTimeEntry: (
    workItemId: string,
    data: { durationSeconds: number; sprintId?: string | null; note?: string | null; loggedAt?: string }
  ) =>
    request<TimeEntry>(`/api/v1/work-items/${workItemId}/time-entries`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateTimeEntry: (
    entryId: string,
    patch: { durationSeconds?: number; note?: string | null; sprintId?: string | null }
  ) =>
    request<TimeEntry>(`/api/v1/work-items/time-entries/${entryId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteTimeEntry: (entryId: string) =>
    request<{ ok: boolean }>(`/api/v1/work-items/time-entries/${entryId}`, {
      method: 'DELETE',
    }),

  // Sprints & Templates
  getSprintTemplates: () => request<SprintTemplate[]>('/api/v1/sprints/templates'),
  createSprintTemplate: (data: Omit<SprintTemplate, 'id' | 'createdAt' | 'updatedAt'>) =>
    request<SprintTemplate>('/api/v1/sprints/templates', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateSprintTemplate: (id: string, patch: Partial<SprintTemplate>) =>
    request<SprintTemplate>(`/api/v1/sprints/templates/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteSprintTemplate: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/sprints/templates/${id}`, { method: 'DELETE' }),

  getSprints: () => request<Sprint[]>('/api/v1/sprints'),
  getActiveSprint: () => request<SprintWithDetails | null>('/api/v1/sprints/active'),
  getSprint: (id: string) => request<SprintWithDetails>(`/api/v1/sprints/${id}`),
  createSprint: (data: {
    name: string;
    goal?: string;
    templateId?: string | null;
    startDate: string;
    endDate: string;
    budgetMinutes: number;
    bufferMinutes: number;
    startImmediately?: boolean;
  }) => request<SprintWithDetails>('/api/v1/sprints', { method: 'POST', body: JSON.stringify(data) }),
  updateSprint: (id: string, patch: Partial<Sprint>) =>
    request<SprintWithDetails>(`/api/v1/sprints/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  startSprint: (id: string) =>
    request<Sprint>(`/api/v1/sprints/${id}/start`, { method: 'POST' }),
  deleteSprint: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/sprints/${id}`, { method: 'DELETE' }),
  pruneSprintHistory: (data: PruneSprintsPayload) =>
    request<PruneSprintsResult>('/api/v1/sprints/history/prune', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getCompletionPreview: (id: string) =>
    request<SprintCompletionPreview>(`/api/v1/sprints/${id}/completion-preview`),
  completeSprint: (id: string, payload: CompleteSprintPayload) =>
    request<CompleteSprintResult>(`/api/v1/sprints/${id}/complete`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSprintReport: (id: string) =>
    request<SprintSummarySnapshot>(`/api/v1/sprints/${id}/report`),
  addSprintItem: (sprintId: string, workItemId: string, addedType?: 'planned' | 'mid_sprint') =>
    request<SprintWithDetails>(`/api/v1/sprints/${sprintId}/items`, {
      method: 'POST',
      body: JSON.stringify({ workItemId, addedType }),
    }),
  removeSprintItem: (sprintId: string, workItemId: string) =>
    request<SprintWithDetails>(`/api/v1/sprints/${sprintId}/items/${workItemId}`, {
      method: 'DELETE',
    }),
  getPlanningProposal: (sprintId: string, useAi = true, language?: 'de' | 'en') =>
    request<PlanningProposal>(`/api/v1/sprints/${sprintId}/planning-proposal`, {
      method: 'POST',
      body: JSON.stringify({ useAi, language }),
    }),
  applyPlanningProposal: (sprintId: string, workItemIds: string[]) =>
    request<SprintWithDetails>(`/api/v1/sprints/${sprintId}/apply-proposal`, {
      method: 'POST',
      body: JSON.stringify({ workItemIds }),
    }),

  // Focus
  getActiveFocus: () => request<FocusSessionDetail | null>('/api/v1/focus/active'),
  startFocus: (data: {
    workItemId: string;
    budgetMinutes?: number | null;
    switchAction?: 'finish_previous' | 'discard_previous';
  }) =>
    request<FocusSessionDetail>('/api/v1/focus/start', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  pauseFocus: (id: string) =>
    request<FocusSessionDetail>(`/api/v1/focus/${id}/pause`, { method: 'POST' }),
  resumeFocus: (id: string) =>
    request<FocusSessionDetail>(`/api/v1/focus/${id}/resume`, { method: 'POST' }),
  finishFocus: (id: string, idempotencyKey?: string, note?: string | null) =>
    request<{ session: FocusSessionDetail; timeEntry: TimeEntry; idempotentReplay: boolean }>(
      `/api/v1/focus/${id}/finish`,
      { method: 'POST', body: JSON.stringify({ idempotencyKey, note }) }
    ),
  discardFocus: (id: string) =>
    request<FocusSessionDetail>(`/api/v1/focus/${id}/discard`, { method: 'POST' }),

  // Rituals
  getRitualTemplates: () => request<RitualTemplate[]>('/api/v1/rituals/templates'),
  createRitualTemplate: (data: {
    type: RitualType;
    name: string;
    defaultDurationMinutes: number;
    recurrence?: RecurrenceRule | null;
    questions: RitualQuestion[];
  }) =>
    request<RitualTemplate>('/api/v1/rituals/templates', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  duplicateRitualTemplate: (id: string) =>
    request<RitualTemplate>(`/api/v1/rituals/templates/${id}/duplicate`, { method: 'POST' }),
  updateRitualTemplate: (
    id: string,
    patch: {
      name?: string;
      defaultDurationMinutes?: number;
      recurrence?: RecurrenceRule | null;
      questions?: RitualQuestion[];
    }
  ) =>
    request<RitualTemplate>(`/api/v1/rituals/templates/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteRitualTemplate: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/rituals/templates/${id}`, { method: 'DELETE' }),
  pruneRitualOccurrences: (data: PruneRitualsPayload) =>
    request<PruneRitualsResult>('/api/v1/rituals/occurrences/prune', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getRitualOccurrences: (status?: string) =>
    request<RitualOccurrence[]>(
      `/api/v1/rituals/occurrences${status ? `?status=${encodeURIComponent(status)}` : ''}`
    ),
  createRitualOccurrence: (data: {
    templateId?: string | null;
    type?: RitualType;
    title?: string;
    scheduledAt?: string;
    durationMinutes?: number;
    recurrence?: RecurrenceRule | null;
    startImmediately?: boolean;
  }) =>
    request<RitualOccurrence>('/api/v1/rituals/occurrences', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateRitualOccurrence: (
    id: string,
    patch: {
      title?: string;
      scheduledAt?: string;
      durationMinutes?: number;
      recurrence?: RecurrenceRule | null;
      status?: 'scheduled' | 'skipped';
      notes?: string | null;
    }
  ) =>
    request<RitualOccurrence>(`/api/v1/rituals/occurrences/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  completeRitualOccurrence: (
    id: string,
    data: {
      answers: RitualAnswer[];
      notes?: string | null;
      linkedWorkItemIds?: string[];
      createNextRecurrence?: boolean;
    }
  ) =>
    request<{ completed: RitualOccurrence; nextOccurrence: RitualOccurrence | null }>(
      `/api/v1/rituals/occurrences/${id}/complete`,
      { method: 'POST', body: JSON.stringify(data) }
    ),
  deleteRitualOccurrence: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/rituals/occurrences/${id}`, { method: 'DELETE' }),
  suggestRefinement: (workItemId: string, language?: 'de' | 'en') =>
    request<{
      acceptanceCriteria: string;
      suggestedSize: 'XS' | 'S' | 'M' | 'L' | 'XL';
      suggestedComplexity: 'easy' | 'moderate' | 'challenging' | 'hard' | 'genius';
      nextStepHint: string;
      suggestedSubtasks?: string[];
    }>('/api/v1/rituals/refine-suggest', {
      method: 'POST',
      body: JSON.stringify({ workItemId, language }),
    }),

  // Sidequests
  getSidequests: () => request<Sidequest[]>('/api/v1/sidequests'),
  createSidequest: (data: {
    title: string;
    notes?: string | null;
    dueAt?: string | null;
    reminderAt?: string | null;
    recurrence?: RecurrenceRule | null;
  }) => request<Sidequest>('/api/v1/sidequests', { method: 'POST', body: JSON.stringify(data) }),
  updateSidequest: (id: string, patch: Partial<Sidequest>) =>
    request<Sidequest>(`/api/v1/sidequests/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  toggleSidequest: (id: string) =>
    request<{ sidequest: Sidequest; nextSidequest: Sidequest | null }>(
      `/api/v1/sidequests/${id}/toggle-complete`,
      { method: 'POST' }
    ),
  convertSidequestToTask: (id: string, projectId?: string | null) =>
    request<{ sidequest: Sidequest; workItem: WorkItem }>(
      `/api/v1/sidequests/${id}/convert-to-task`,
      { method: 'POST', body: JSON.stringify({ projectId }) }
    ),
  deleteSidequest: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/sidequests/${id}`, { method: 'DELETE' }),
  pruneSidequests: (data: PruneSidequestsPayload) =>
    request<PruneSidequestsResult>('/api/v1/sidequests/prune', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Calendar & Google
  getGoogleCalendarLink: (data: {
    title: string;
    startIso: string;
    durationMinutes?: number;
    description?: string | null;
    recurrence?: RecurrenceRule | null;
  }) =>
    request<{ url: string }>('/api/v1/calendar/google-link', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getGoogleAuthUrl: () =>
    request<{ url: string; redirectUri: string }>('/api/v1/calendar/google/auth-url'),
  disconnectGoogle: () =>
    request<{ ok: boolean }>('/api/v1/calendar/google/disconnect', { method: 'POST' }),
  syncGoogleCalendar: () =>
    request<GoogleCalendarSyncResult>('/api/v1/calendar/google/sync', { method: 'POST' }),
  pushGoogleEvent: (data: {
    title: string;
    startIso: string;
    durationMinutes: number;
    description?: string | null;
    recurrence?: RecurrenceRule | null;
  }) =>
    request<{ htmlLink: string }>('/api/v1/calendar/google/push-event', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  pushGoogleTask: (data: { title: string; notes?: string | null; dueIso?: string | null }) =>
    request<{ id: string }>('/api/v1/calendar/google/push-task', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Export / Import / Demo
  exportWorkspace: () => request<ExportPayloadV1>('/api/v1/export'),
  importWorkspace: (payload: unknown, dryRun: boolean) =>
    request<ImportDryRunResult>(`/api/v1/import?dryRun=${dryRun}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  seedDemo: () => request<{ ok: boolean }>('/api/v1/demo-seed', { method: 'POST' }),
  resetWorkspace: () => request<{ ok: boolean }>('/api/v1/reset-workspace', { method: 'POST' }),
};
