export type Language = 'de' | 'en';
export type ThemePreference = 'system' | 'light' | 'dark';
export type TextScale = 'normal' | 'large' | 'xl';

export type ColumnCategory = 'open' | 'in_progress' | 'done';
export type TaskSize = 'XS' | 'S' | 'M' | 'L' | 'XL';
export type TaskComplexity = 'easy' | 'moderate' | 'challenging' | 'hard' | 'genius';
export type RelationType = 'blocks' | 'subtask_of' | 'related_to';

export type SprintStatus = 'planned' | 'active' | 'completed';
export type MembershipAddedType = 'planned' | 'carryover' | 'mid_sprint';
export type FinalDisposition = 'completed' | 'carried_over' | 'returned_to_backlog';

export type FocusSessionStatus = 'running' | 'paused' | 'completed' | 'discarded';
export type TimeEntrySource = 'focus' | 'manual';

export type RitualType = 'planning' | 'daily' | 'refinement' | 'review' | 'retrospective';
export type RitualStatus = 'scheduled' | 'completed' | 'skipped';
export type RecurrenceFrequency =
  | 'none'
  | 'daily'
  | 'weekdays'
  | 'weekly'
  | 'biweekly'
  | 'monthly'
  | 'custom_days';

export type SidequestStatus = 'open' | 'done';

export type SizeMinutesMap = Record<TaskSize, number>;

export interface RecurrenceRule {
  frequency: RecurrenceFrequency;
  intervalDays?: number | null;
}

export interface WorkspaceSettings {
  language: Language;
  theme: ThemePreference;
  textScale: TextScale;
  sizeMinutes: SizeMinutesMap;
  focusBgColor: string;
  uiPrimaryColor: string;
  uiDetailColor: string;
  uiSurfaceColor: string;
  geminiModel: string;
  hasGeminiApiKey: boolean;
  geminiApiKeyMasked: string | null;
  calendarFeedToken: string;
  apiToken: string;
  hasGoogleOAuthConfig: boolean;
  googleClientIdMasked: string | null;
  googleConnectedEmail: string | null;
  googleCalendarId: string | null;
  googleCalendarName: string | null;
  googleCalendarAutoSync: boolean;
  googleSyncIncludeTasks: boolean;
  googleLastSyncAt: string | null;
  googleLastSyncError: string | null;
  googleSyncedEventCount: number;
  updatedAt: string;
}

export interface WorkspaceSettingsUpdate {
  language?: Language;
  theme?: ThemePreference;
  textScale?: TextScale;
  sizeMinutes?: Partial<SizeMinutesMap>;
  focusBgColor?: string;
  uiPrimaryColor?: string;
  uiDetailColor?: string;
  uiSurfaceColor?: string;
  geminiApiKey?: string | null;
  geminiModel?: string;
  googleClientId?: string | null;
  googleClientSecret?: string | null;
  googleCalendarAutoSync?: boolean;
  googleSyncIncludeTasks?: boolean;
  regenerateCalendarFeedToken?: boolean;
  regenerateApiToken?: boolean;
}

export interface Project {
  id: string;
  goalId: string | null;
  name: string;
  description: string | null;
  color: string;
  icon: string | null;
  archived: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  createdAt: string;
}

export interface WorkflowColumn {
  id: string;
  name: string;
  category: ColumnCategory;
  color: string;
  sortOrder: number;
  wipLimit: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Goal {
  id: string;
  title: string;
  description: string | null;
  targetDate: string | null;
  status: 'active' | 'achieved' | 'archived';
  createdAt: string;
  updatedAt: string;
}

export interface Milestone {
  id: string;
  goalId: string | null;
  projectId: string | null;
  title: string;
  description: string | null;
  targetDate: string | null;
  completedAt: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface MilestoneWithProgress extends Milestone {
  totalTasks: number;
  completedTasks: number;
}

export interface GoalWithMilestones extends Goal {
  milestones: MilestoneWithProgress[];
}

export interface WorkItem {
  id: string;
  title: string;
  description: string | null;
  acceptanceCriteria: string | null;
  projectId: string | null;
  columnId: string;
  size: TaskSize | null;
  complexity: TaskComplexity | null;
  remainingMinutes: number | null;
  dueDate: string | null;
  externalDependency: string | null;
  externalDependencyDate: string | null;
  needsRefinement: boolean;
  pinnedForToday: boolean;
  milestoneId: string | null;
  backlogOrder: number;
  columnOrder: number;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorkItemEnriched extends WorkItem {
  tags: Tag[];
  effectiveMinutes: number | null;
  totalLoggedSeconds: number;
  activeSprintId: string | null;
  activeSprintMembership: SprintMembership | null;
  hasActiveBlocker: boolean;
  blockerCount: number;
}

export interface TaskRelationView {
  id: string;
  sourceId: string;
  targetId: string;
  type: RelationType;
  direction: 'outgoing' | 'incoming';
  otherItemId: string;
  otherItemTitle: string;
  otherItemColumnId: string;
  otherItemColumnName: string;
  otherItemColumnCategory: ColumnCategory;
  isResolved: boolean;
  createdAt: string;
}

export interface WorkItemDetail extends WorkItemEnriched {
  relations: TaskRelationView[];
  timeEntries: TimeEntryWithSprint[];
  sprintHistory: SprintHistoryEntry[];
}

export interface SprintHistoryEntry {
  sprintId: string;
  sprintName: string;
  sprintStatus: SprintStatus;
  addedType: MembershipAddedType;
  finalDisposition: FinalDisposition | null;
  finalColumnName: string | null;
  loggedSecondsInSprint: number;
}

export interface TaskRelation {
  id: string;
  sourceId: string;
  targetId: string;
  type: RelationType;
  createdAt: string;
}

export interface SprintTemplate {
  id: string;
  name: string;
  durationDays: number;
  budgetMinutes: number;
  bufferMinutes: number;
  ritualTemplateIds: string[];
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SprintSummaryItemSnapshot {
  workItemId: string;
  title: string;
  projectId: string | null;
  projectName: string | null;
  addedType: MembershipAddedType;
  plannedMinutesSnapshot: number | null;
  finalColumnId: string;
  finalColumnName: string;
  finalColumnCategory: ColumnCategory;
  finalDisposition: FinalDisposition;
  finalRemainingMinutes: number | null;
  loggedSecondsInSprint: number;
}

export interface SprintSummarySnapshot {
  sprintId: string;
  sprintName: string;
  goal: string;
  goalAchieved: boolean | null;
  reviewNote: string | null;
  startDate: string;
  endDate: string;
  completedAt: string;
  budgetMinutes: number;
  bufferMinutes: number;
  completedCount: number;
  carriedOverCount: number;
  returnedToBacklogCount: number;
  totalLoggedSeconds: number;
  items: SprintSummaryItemSnapshot[];
}

export interface Sprint {
  id: string;
  name: string;
  goal: string;
  status: SprintStatus;
  templateId: string | null;
  startDate: string;
  endDate: string;
  budgetMinutes: number;
  bufferMinutes: number;
  completedAt: string | null;
  reviewNote: string | null;
  goalAchieved: boolean | null;
  completionIdempotencyKey: string | null;
  summarySnapshot: SprintSummarySnapshot | null;
  createdAt: string;
  updatedAt: string;
}

export interface SprintMembership {
  id: string;
  sprintId: string;
  workItemId: string;
  addedAt: string;
  addedType: MembershipAddedType;
  plannedMinutesSnapshot: number | null;
  carriedOverFromSprintId: string | null;
  finalColumnId: string | null;
  finalColumnName: string | null;
  finalColumnCategory: ColumnCategory | null;
  finalDisposition: FinalDisposition | null;
  finalRemainingMinutes: number | null;
}

export interface SprintCapacitySummary {
  budgetMinutes: number;
  bufferMinutes: number;
  netBudgetMinutes: number;
  plannedMinutes: number;
  remainingAvailableMinutes: number;
  overbookedMinutes: number;
  unestimatedCount: number;
  totalLoggedSeconds: number;
}

export interface SprintWithDetails extends Sprint {
  items: WorkItemEnriched[];
  capacity: SprintCapacitySummary;
}

export interface FocusInterval {
  id: string;
  sessionId: string;
  startedAt: string;
  endedAt: string | null;
}

export interface FocusSession {
  id: string;
  workItemId: string;
  sprintId: string | null;
  status: FocusSessionStatus;
  budgetMinutes: number | null;
  startedAt: string;
  endedAt: string | null;
  finishIdempotencyKey: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FocusSessionDetail extends FocusSession {
  workItemTitle: string;
  projectId: string | null;
  projectName: string | null;
  projectColor: string | null;
  intervals: FocusInterval[];
  elapsedSeconds: number;
}

export interface TimeEntry {
  id: string;
  workItemId: string;
  sprintId: string | null;
  focusSessionId: string | null;
  durationSeconds: number;
  source: TimeEntrySource;
  note: string | null;
  loggedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface TimeEntryWithSprint extends TimeEntry {
  sprintName: string | null;
}

export type RitualFieldType =
  | 'text'
  | 'create_sprint_ticket'
  | 'create_backlog_ticket'
  | 'create_sidequest';

export interface RitualQuestion {
  id: string;
  fieldType?: RitualFieldType;
  promptDe: string;
  promptEn: string;
  placeholderDe?: string;
  placeholderEn?: string;
}

export interface SplitWorkItemPayload {
  subtasks: Array<{
    title: string;
    description?: string | null;
    size?: TaskSize | null;
    complexity?: TaskComplexity | null;
    needsRefinement?: boolean;
  }>;
  parentAction: 'keep_as_parent' | 'archive_parent';
}

export interface SplitWorkItemResult {
  parent: WorkItemDetail;
  createdItems: WorkItemDetail[];
}

export interface PruneRitualsPayload {
  mode: 'days' | 'sprints';
  value: number;
  dryRun?: boolean;
}

export interface PruneRitualsResult {
  dryRun: boolean;
  count: number;
  deletedIds: string[];
}

export interface PruneSprintsPayload {
  mode: 'days' | 'sprints';
  value: number;
  dryRun?: boolean;
}

export interface PruneSprintsResult {
  dryRun: boolean;
  count: number;
  deletedIds: string[];
}

export interface PruneSidequestsPayload {
  days: number;
  dryRun?: boolean;
}

export interface PruneSidequestsResult {
  dryRun: boolean;
  count: number;
  deletedIds: string[];
}

export interface RitualAnswer {
  questionId: string;
  promptSnapshot: string;
  answer: string;
}

export interface RitualTemplate {
  id: string;
  type: RitualType;
  name: string;
  defaultDurationMinutes: number;
  recurrence: RecurrenceRule | null;
  questions: RitualQuestion[];
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RitualOccurrence {
  id: string;
  templateId: string | null;
  type: RitualType;
  title: string;
  sprintId: string | null;
  scheduledAt: string;
  durationMinutes: number;
  recurrence: RecurrenceRule | null;
  status: RitualStatus;
  startedAt: string | null;
  completedAt: string | null;
  questionsSnapshot: RitualQuestion[];
  answersSnapshot: RitualAnswer[];
  linkedWorkItemIds: string[];
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Sidequest {
  id: string;
  title: string;
  notes: string | null;
  dueAt: string | null;
  reminderAt: string | null;
  recurrence: RecurrenceRule | null;
  status: SidequestStatus;
  completedAt: string | null;
  convertedWorkItemId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SprintCompletionPreview {
  sprint: Sprint;
  activeFocusSession: FocusSessionDetail | null;
  completedItems: WorkItemEnriched[];
  openItems: WorkItemEnriched[];
  plannedNextSprints: Sprint[];
  templates: SprintTemplate[];
  totalLoggedSeconds: number;
  isPastEndDate: boolean;
}

export interface CarryoverDecision {
  workItemId: string;
  action: 'carry_over' | 'return_to_backlog';
  remainingMinutesOverride?: number | null;
}

export interface NextSprintConfig {
  mode: 'existing' | 'create' | 'none';
  existingSprintId?: string;
  name?: string;
  goal?: string;
  templateId?: string | null;
  startDate?: string;
  endDate?: string;
  budgetMinutes?: number;
  bufferMinutes?: number;
}

export interface CompleteSprintPayload {
  idempotencyKey: string;
  activeFocusAction?: 'finish_and_book' | 'discard';
  goalAchieved?: boolean | null;
  reviewNote?: string | null;
  carryoverDecisions: CarryoverDecision[];
  nextSprint: NextSprintConfig;
}

export interface CompleteSprintResult {
  completedSprint: Sprint;
  nextSprint: Sprint | null;
  report: SprintSummarySnapshot;
  idempotentReplay: boolean;
}

export interface PlanningCandidateItem {
  workItem: WorkItemEnriched;
  effectiveMinutes: number | null;
  priorityRank: number;
  reason?: string;
}

export interface PlanningSuggestedPick {
  workItemId: string;
  title: string;
  effectiveMinutes: number;
  rationale: string;
}

export interface PlanningProposal {
  sprintId: string;
  mode: 'gemini' | 'deterministic_fallback';
  fallbackReason: string | null;
  modelUsed: string | null;
  budgetMinutes: number;
  bufferMinutes: number;
  netBudgetMinutes: number;
  alreadyCommittedMinutes: number;
  remainingAvailableMinutes: number;
  proposedTotalMinutes: number;
  summary: string;
  recommended: PlanningSuggestedPick[];
  overflowWarnings: Array<{
    workItemId: string;
    title: string;
    effectiveMinutes: number;
    reason: string;
  }>;
  unestimated: PlanningCandidateItem[];
  needsRefinement: PlanningCandidateItem[];
  excluded: Array<PlanningCandidateItem & { exclusionReason: string }>;
}

export interface ExportPayloadV1 {
  schemaVersion: 1;
  exportedAt: string;
  settings: {
    language: Language;
    theme: ThemePreference;
    textScale: TextScale;
    sizeMinutes: SizeMinutesMap;
    focusBgColor: string;
    uiPrimaryColor?: string;
    uiDetailColor?: string;
    uiSurfaceColor?: string;
    geminiModel: string;
  };
  projects: Project[];
  tags: Tag[];
  workflowColumns: WorkflowColumn[];
  goals: Goal[];
  milestones: Milestone[];
  workItems: Array<WorkItem & { tagIds: string[] }>;
  taskRelations: TaskRelation[];
  sprintTemplates: SprintTemplate[];
  sprints: Sprint[];
  sprintMemberships: SprintMembership[];
  focusSessions: FocusSession[];
  focusIntervals: FocusInterval[];
  timeEntries: TimeEntry[];
  ritualTemplates: RitualTemplate[];
  ritualOccurrences: RitualOccurrence[];
  sidequests: Sidequest[];
}

export interface ImportDryRunResult {
  valid: boolean;
  dryRun: boolean;
  errors: string[];
  counts: {
    projects: number;
    tags: number;
    workflowColumns: number;
    goals: number;
    milestones: number;
    workItems: number;
    taskRelations: number;
    sprintTemplates: number;
    sprints: number;
    sprintMemberships: number;
    focusSessions: number;
    timeEntries: number;
    ritualTemplates: number;
    ritualOccurrences: number;
    sidequests: number;
  };
}

export interface GoogleCalendarSyncResult {
  calendarId: string;
  calendarName: string;
  created: number;
  updated: number;
  deleted: number;
  unchanged: number;
  totalActive: number;
  syncedAt: string;
}
