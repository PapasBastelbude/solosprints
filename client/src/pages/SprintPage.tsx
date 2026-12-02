import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Columns3,
  Kanban,
  List,
  Play,
  Plus,
  Sparkles,
} from 'lucide-react';
import type {
  Project,
  Sprint,
  SprintTemplate,
  SprintWithDetails,
  WorkflowColumn,
  WorkItemEnriched,
} from '@solo-sprints/shared';
import { api } from '../api/client.js';
import { ColumnManagerModal } from '../components/ColumnManagerModal.js';
import { KanbanBoard } from '../components/KanbanBoard.js';
import { SprintListView } from '../components/SprintListView.js';
import { SprintPlanningModal } from '../components/SprintPlanningModal.js';
import { useOrientation } from '../hooks/useOrientation.js';
import { useI18n } from '../i18n/index.js';
import {
  addDaysYmd,
  localEndOfDayIso,
  localStartOfDayIso,
  toLocalYmd,
} from '../utils/dates.js';

interface Props {
  sprints: Sprint[];
  selectedSprint: SprintWithDetails | null;
  selectedSprintId: string | null;
  onSelectSprintId: (id: string) => void;
  columns: WorkflowColumn[];
  projects: Project[];
  templates: SprintTemplate[];
  hasGeminiApiKey: boolean;
  onRefresh: () => Promise<void>;
  onOpenDetail: (id: string) => void;
  onStartFocus: (id: string) => void;
  onMoveTask: (workItemId: string, targetColumnId: string) => Promise<void>;
  onOpenCompleteWizard: (sprintId: string) => void;
}

export function SprintPage({
  sprints,
  selectedSprint,
  selectedSprintId,
  onSelectSprintId,
  columns,
  projects,
  templates,
  hasGeminiApiKey,
  onRefresh,
  onOpenDetail,
  onStartFocus,
  onMoveTask,
  onOpenCompleteWizard,
}: Props) {
  const { t } = useI18n();
  const { isLandscape } = useOrientation();

  // Persisted across Portrait <-> Landscape rotation!
  const [projectFilter, setProjectFilter] = useState<string>('');
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board');
  const [activeColumnId, setActiveColumnId] = useState<string>(columns[0]?.id || '');

  const [planningOpen, setPlanningOpen] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);

  useEffect(() => {
    if (columns.length > 0 && !columns.some((c) => c.id === activeColumnId)) {
      setActiveColumnId(columns[0].id);
    }
  }, [columns, activeColumnId]);

  const projectsById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const filteredItems = useMemo(() => {
    if (!selectedSprint) return [];
    if (!projectFilter) return selectedSprint.items;
    if (projectFilter === '__none__') {
      return selectedSprint.items.filter((i) => i.projectId === null);
    }
    return selectedSprint.items.filter((i) => i.projectId === projectFilter);
  }, [selectedSprint, projectFilter]);

  const handleMoveTask = async (workItemId: string, targetColumnId: string) => {
    await onMoveTask(workItemId, targetColumnId);
  };

  const handleTogglePinToday = async (item: WorkItemEnriched) => {
    await api.updateWorkItem(item.id, { pinnedForToday: !item.pinnedForToday });
    await onRefresh();
  };

  const handleRemoveFromSprint = async (workItemId: string) => {
    if (!selectedSprint) return;
    await api.removeSprintItem(selectedSprint.id, workItemId);
    await onRefresh();
  };

  const handleCreateNewSprint = async () => {
    const defTpl = templates.find((x) => x.isDefault) || templates[0];
    const today = toLocalYmd(new Date());
    const days = defTpl?.durationDays ?? 7;
    const endYmd = addDaysYmd(today, days);
    const hasActive = sprints.some((s) => s.status === 'active');

    const created = await api.createSprint({
      name: `Sprint ${sprints.length + 1}`,
      goal: '',
      templateId: defTpl?.id ?? null,
      startDate: localStartOfDayIso(today),
      endDate: localEndOfDayIso(endYmd),
      budgetMinutes: defTpl?.budgetMinutes ?? 360,
      bufferMinutes: defTpl?.bufferMinutes ?? 60,
      startImmediately: !hasActive,
    });
    onSelectSprintId(created.id);
    await onRefresh();
    setPlanningOpen(true);
  };

  const handleStartPlannedSprint = async () => {
    if (!selectedSprint) return;
    await api.startSprint(selectedSprint.id);
    await onRefresh();
  };

  const visibleSprints = sprints.filter((s) => s.status !== 'completed');

  return (
    <div className="space-y-4">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedSprintId || ''}
            onChange={(e) => onSelectSprintId(e.target.value)}
            aria-label={t.sprint.sprintSelector}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold dark:border-slate-700 dark:bg-slate-900"
          >
            {visibleSprints.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.status === 'active' ? t.sprint.statusActive : t.sprint.statusPlanned})
              </option>
            ))}
          </select>

          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            aria-label={t.task.project}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="">{t.app.allProjects}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* View toggle: Board / List */}
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                viewMode === 'board'
                  ? 'btn-accent'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Kanban className="h-3.5 w-3.5" />
              <span>{t.sprint.boardView}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                viewMode === 'list'
                  ? 'btn-accent'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              <span>{t.sprint.listView}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setColumnsOpen(true)}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-900"
          >
            <Columns3 className="h-3.5 w-3.5" />
            <span>{t.sprint.columnsButton}</span>
          </button>

          {selectedSprint && (
            <button
              type="button"
              onClick={() => setPlanningOpen(true)}
              className="btn-accent inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{t.sprint.planSprint}</span>
            </button>
          )}

          {selectedSprint?.status === 'planned' && !sprints.some((s) => s.status === 'active') && (
            <button
              type="button"
              onClick={handleStartPlannedSprint}
              className="btn-detail inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{t.sprint.startSprint}</span>
            </button>
          )}

          {selectedSprint?.status === 'active' && (
            <button
              type="button"
              onClick={() => onOpenCompleteWizard(selectedSprint.id)}
              className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{t.sprint.completeSprint}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCreateNewSprint}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-900"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t.sprint.newSprint}</span>
          </button>
        </div>
      </div>

      {/* Sprint Goal & Capacity Bar */}
      {selectedSprint ? (
        <div className="tech-card rounded-2xl p-3.5">
          {selectedSprint.goal && (
            <p className="mb-2 text-sm font-medium text-slate-800 dark:text-slate-200">
              {selectedSprint.goal}
            </p>
          )}
          <div className="font-mono-tech flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {new Date(selectedSprint.startDate).toLocaleDateString()} –{' '}
              {new Date(selectedSprint.endDate).toLocaleDateString()}
            </span>
            <span>
              <strong>{t.sprint.planned}:</strong> {selectedSprint.capacity.plannedMinutes}{' '}
              {t.app.minutesShort}
            </span>
            <span>
              <strong>{t.sprint.netBudget}:</strong> {selectedSprint.capacity.netBudgetMinutes}{' '}
              {t.app.minutesShort}
            </span>
            <span>
              <strong>{t.sprint.buffer}:</strong> {selectedSprint.capacity.bufferMinutes}{' '}
              {t.app.minutesShort}
            </span>
            <span>
              <strong>{t.sprint.logged}:</strong>{' '}
              {Math.round(selectedSprint.capacity.totalLoggedSeconds / 60)} {t.app.minutesShort}
            </span>
            {selectedSprint.capacity.unestimatedCount > 0 && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium dark:bg-slate-800">
                +{selectedSprint.capacity.unestimatedCount} {t.sprint.unestimatedCount}
              </span>
            )}
            {selectedSprint.capacity.overbookedMinutes > 0 && (
              <span className="rounded-full bg-rose-100 px-2 py-0.5 font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                {t.app.overbooked} {selectedSprint.capacity.overbookedMinutes}{' '}
                {t.app.minutesShort}
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900">
          <p className="mb-3 text-sm text-slate-500">{t.today.noActiveSprint}</p>
          <button
            type="button"
            onClick={handleCreateNewSprint}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
          >
            <Plus className="h-4 w-4" />
            <span>{t.sprint.newSprint}</span>
          </button>
        </div>
      )}

      {/* Board or List View */}
      {selectedSprint && viewMode === 'board' && (
        <KanbanBoard
          columns={columns}
          items={filteredItems}
          projectsById={projectsById}
          isLandscape={isLandscape}
          activeColumnId={activeColumnId}
          onChangeActiveColumnId={setActiveColumnId}
          onMoveTask={handleMoveTask}
          onOpenDetail={onOpenDetail}
          onStartFocus={onStartFocus}
          onTogglePinToday={handleTogglePinToday}
          onRemoveFromSprint={handleRemoveFromSprint}
        />
      )}

      {selectedSprint && viewMode === 'list' && (
        <SprintListView
          columns={columns}
          items={filteredItems}
          projectsById={projectsById}
          onMoveTask={handleMoveTask}
          onOpenDetail={onOpenDetail}
          onStartFocus={onStartFocus}
          onTogglePinToday={handleTogglePinToday}
        />
      )}

      <SprintPlanningModal
        open={planningOpen}
        sprint={selectedSprint}
        templates={templates}
        hasGeminiApiKey={hasGeminiApiKey}
        onClose={() => setPlanningOpen(false)}
        onApplied={onRefresh}
      />

      <ColumnManagerModal
        open={columnsOpen}
        columns={columns}
        onClose={() => setColumnsOpen(false)}
        onUpdated={onRefresh}
      />
    </div>
  );
}
