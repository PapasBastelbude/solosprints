import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Flag,
  Plus,
  RotateCcw,
  Search,
} from 'lucide-react';
import type {
  GoalWithMilestones,
  MilestoneWithProgress,
  Project,
  Sprint,
  Tag,
  WorkflowColumn,
  WorkItemEnriched,
} from '@solo-sprints/shared';
import { api } from '../api/client.js';
import { MilestoneOptions } from '../components/MilestoneOptions.js';
import { useI18n } from '../i18n/index.js';

type BacklogSort = 'manual' | 'status' | 'milestone' | 'status_milestone';

interface Props {
  items: WorkItemEnriched[];
  projects: Project[];
  columns: WorkflowColumn[];
  goals: GoalWithMilestones[];
  milestones: MilestoneWithProgress[];
  tags: Tag[];
  activeSprint: Sprint | null;
  onRefresh: () => Promise<void>;
  onOpenDetail: (id: string) => void;
}

export function BacklogPage({
  items,
  projects,
  columns,
  goals,
  milestones,
  tags,
  activeSprint,
  onRefresh,
  onOpenDetail,
}: Props) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'all' | 'inbox' | 'refinement'>('all');
  const [projectFilter, setProjectFilter] = useState('');
  const [milestoneFilter, setMilestoneFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [sortBy, setSortBy] = useState<BacklogSort>('manual');
  const [search, setSearch] = useState('');

  const projectsById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const columnsById = useMemo(
    () => new Map(columns.map((c) => [c.id, c])),
    [columns]
  );

  const milestonesById = useMemo(
    () => new Map(milestones.map((m) => [m.id, m])),
    [milestones]
  );

  const hasActiveFilters = Boolean(
    projectFilter || milestoneFilter || tagFilter || search.trim()
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.filter((item) => {
      if (tab === 'inbox' && item.projectId !== null) return false;
      if (tab === 'refinement' && !item.needsRefinement) return false;
      if (projectFilter === '__none__' && item.projectId !== null) return false;
      if (projectFilter && projectFilter !== '__none__' && item.projectId !== projectFilter) {
        return false;
      }
      if (milestoneFilter === '__none__' && item.milestoneId !== null) return false;
      if (
        milestoneFilter &&
        milestoneFilter !== '__none__' &&
        item.milestoneId !== milestoneFilter
      ) {
        return false;
      }
      if (tagFilter && !item.tags.some((tg) => tg.id === tagFilter)) return false;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !(item.description || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    if (sortBy === 'manual') return list;

    const compareStatus = (a: WorkItemEnriched, b: WorkItemEnriched) => {
      const orderA = columnsById.get(a.columnId)?.sortOrder ?? 9999;
      const orderB = columnsById.get(b.columnId)?.sortOrder ?? 9999;
      return orderA - orderB;
    };

    const compareMilestone = (a: WorkItemEnriched, b: WorkItemEnriched) => {
      const msA = a.milestoneId ? milestonesById.get(a.milestoneId)?.title : undefined;
      const msB = b.milestoneId ? milestonesById.get(b.milestoneId)?.title : undefined;
      if (msA && msB) return msA.localeCompare(msB, undefined, { sensitivity: 'base' });
      if (msA) return -1;
      if (msB) return 1;
      return 0;
    };

    return [...list].sort((a, b) => {
      if (sortBy === 'status') {
        const diff = compareStatus(a, b);
        if (diff !== 0) return diff;
      } else if (sortBy === 'milestone') {
        const diff = compareMilestone(a, b);
        if (diff !== 0) return diff;
      } else if (sortBy === 'status_milestone') {
        const sDiff = compareStatus(a, b);
        if (sDiff !== 0) return sDiff;
        const mDiff = compareMilestone(a, b);
        if (mDiff !== 0) return mDiff;
      }
      return a.backlogOrder - b.backlogOrder;
    });
  }, [
    items,
    tab,
    projectFilter,
    milestoneFilter,
    tagFilter,
    search,
    sortBy,
    columnsById,
    milestonesById,
  ]);

  const handleReorder = async (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= filtered.length) return;
    const itemA = filtered[index];
    const itemB = filtered[targetIdx];

    const fullIds = items.map((i) => i.id);
    const posA = fullIds.indexOf(itemA.id);
    const posB = fullIds.indexOf(itemB.id);
    if (posA === -1 || posB === -1) return;
    [fullIds[posA], fullIds[posB]] = [fullIds[posB], fullIds[posA]];
    await api.reorderBacklog(fullIds);
    await onRefresh();
  };

  const handleAddToActiveSprint = async (workItemId: string) => {
    if (!activeSprint) return;
    await api.addSprintItem(activeSprint.id, workItemId, 'mid_sprint');
    await onRefresh();
  };

  const resetFilters = () => {
    setProjectFilter('');
    setMilestoneFilter('');
    setTagFilter('');
    setSearch('');
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{t.backlog.title}</h1>
      </header>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            { id: 'all', label: t.backlog.all },
            { id: 'inbox', label: t.backlog.inbox },
            { id: 'refinement', label: t.backlog.refinement },
          ] as const
        ).map((tb) => (
          <button
            key={tb.id}
            type="button"
            onClick={() => setTab(tb.id)}
            className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
              tab === tb.id
                ? 'btn-accent'
                : 'tech-card text-slate-700 dark:text-slate-300'
            }`}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {/* Filters & Sorting */}
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.backlog.searchPlaceholder}
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
        </div>

        <select
          aria-label={t.task.project}
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="">{t.app.allProjects}</option>
          <option value="__none__">{t.app.noProjectInbox}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <select
          aria-label={t.task.milestone}
          value={milestoneFilter}
          onChange={(e) => setMilestoneFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="">{t.backlog.allMilestones}</option>
          <option value="__none__">{t.backlog.noMilestone}</option>
          <MilestoneOptions projects={projects} goals={goals} milestones={milestones} />
        </select>

        {tags.length > 0 && (
          <select
            aria-label={t.backlog.filterTag}
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="">{t.backlog.filterTag}: Alle</option>
            {tags.map((tg) => (
              <option key={tg.id} value={tg.id}>
                #{tg.name}
              </option>
            ))}
          </select>
        )}

        <select
          aria-label="Sortierung"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as BacklogSort)}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="manual">{t.backlog.sortManual}</option>
          <option value="status">{t.backlog.sortStatus}</option>
          <option value="milestone">{t.backlog.sortMilestone}</option>
          <option value="status_milestone">{t.backlog.sortStatusMilestone}</option>
        </select>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:border-accent hover:text-accent dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t.backlog.resetFilters}</span>
          </button>
        )}
      </div>

      {/* Items List */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">
          {t.backlog.empty}
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((item, idx) => {
            const proj = item.projectId ? projectsById.get(item.projectId) : undefined;
            const col = columnsById.get(item.columnId);
            const ms = item.milestoneId ? milestonesById.get(item.milestoneId) : undefined;
            const inSprint = Boolean(item.activeSprintId);
            return (
              <div
                key={item.id}
                className="tech-card tech-interactive group flex items-center justify-between gap-2 rounded-xl p-3 hover:border-accent"
              >
                {sortBy === 'manual' && (
                  <div className="flex flex-col gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      aria-label={t.backlog.moveUp}
                      onClick={() => handleReorder(idx, -1)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-25 dark:hover:bg-slate-800"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === filtered.length - 1}
                      aria-label={t.backlog.moveDown}
                      onClick={() => handleReorder(idx, 1)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-25 dark:hover:bg-slate-800"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                <div
                  className="min-w-0 flex-1 cursor-pointer"
                  onClick={() => onOpenDetail(item.id)}
                >
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {proj ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 font-medium dark:bg-slate-800">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: proj.color }}
                        />
                        {proj.name}
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                        {t.backlog.inbox}
                      </span>
                    )}
                    {col && (
                      <span className="font-mono-tech inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: col.color }}
                        />
                        {col.name}
                      </span>
                    )}
                    {ms && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 font-medium text-accent dark:bg-slate-800">
                        <Flag className="h-3 w-3 shrink-0" />
                        <span className="max-w-[160px] truncate">{ms.title}</span>
                      </span>
                    )}
                    {item.needsRefinement && (
                      <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                        Refinement
                      </span>
                    )}
                    {item.hasActiveBlocker && (
                      <span className="inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 font-medium text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                        <AlertTriangle className="h-3 w-3" />
                        {t.backlog.blockedBadge}
                      </span>
                    )}
                    {item.effectiveMinutes !== null ? (
                      <span className="text-slate-500">
                        {item.size ? `${item.size} · ` : ''}
                        {item.effectiveMinutes} {t.app.minutesShort}
                      </span>
                    ) : (
                      <span className="italic text-slate-400">{t.app.unestimated}</span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate font-semibold transition-colors group-hover:text-accent">
                    {item.title}
                  </p>
                </div>

                {activeSprint &&
                  (inSprint ? (
                    <span className="shrink-0 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                      {t.backlog.inActiveSprint}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleAddToActiveSprint(item.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t.backlog.addToSprint}</span>
                    </button>
                  ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
