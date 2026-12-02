import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Trash2,
} from 'lucide-react';
import type { PruneSprintsResult, Sprint } from '@solo-sprints/shared';
import { api } from '../api/client.js';
import { useI18n } from '../i18n/index.js';

interface Props {
  sprints: Sprint[];
  onRefresh: () => Promise<void>;
}

export function HistoryPage({ sprints, onRefresh }: Props) {
  const { t } = useI18n();
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [pruneMode, setPruneMode] = useState<'days' | 'sprints'>('days');
  const [pruneValue, setPruneValue] = useState('30');
  const [prunePreview, setPrunePreview] = useState<PruneSprintsResult | null>(null);

  const completed = useMemo(
    () =>
      sprints
        .filter((s) => s.status === 'completed')
        .sort(
          (a, b) =>
            Date.parse(b.completedAt || b.endDate) - Date.parse(a.completedAt || a.endDate)
        ),
    [sprints]
  );

  const toggleItem = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handlePruneDryRun = async () => {
    const val = Math.max(0, Number.parseInt(pruneValue, 10) || 0);
    const res = await api.pruneSprintHistory({ mode: pruneMode, value: val, dryRun: true });
    setPrunePreview(res);
  };

  const handlePruneExecute = async () => {
    const val = Math.max(0, Number.parseInt(pruneValue, 10) || 0);
    await api.pruneSprintHistory({ mode: pruneMode, value: val, dryRun: false });
    setPrunePreview(null);
    await onRefresh();
  };

  const handleDeleteSingle = async (id: string) => {
    setDeletingId(id);
    try {
      await api.deleteSprint(id);
      setConfirmDeleteId(null);
      setExpandedIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      await onRefresh();
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{t.history.title}</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">{t.history.subtitle}</p>
      </header>

      {completed.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">
          {t.history.empty}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Collapse/Expand + Prune Toolbar (matches Ritual History) */}
          <div className="tech-card flex flex-wrap items-center justify-between gap-2 rounded-2xl p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setExpandedIds(new Set(completed.map((sp) => sp.id)))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium dark:border-slate-700"
              >
                <ChevronsUpDown className="h-3.5 w-3.5" />
                <span>{t.history.expandAll}</span>
              </button>
              <button
                type="button"
                onClick={() => setExpandedIds(new Set())}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium dark:border-slate-700"
              >
                <ChevronsDownUp className="h-3.5 w-3.5" />
                <span>{t.history.collapseAll}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-medium text-slate-500">{t.history.pruneOlderThan}</span>
              <input
                type="number"
                min={0}
                value={pruneValue}
                onChange={(e) => {
                  setPruneValue(e.target.value);
                  setPrunePreview(null);
                }}
                aria-label={t.history.pruneOlderThan}
                className="font-mono-tech w-14 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
              <select
                value={pruneMode}
                onChange={(e) => {
                  setPruneMode(e.target.value as 'days' | 'sprints');
                  setPrunePreview(null);
                }}
                aria-label={t.history.pruneOlderThan}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="days">{t.history.pruneDays}</option>
                <option value="sprints">{t.history.pruneSprints}</option>
              </select>
              <button
                type="button"
                onClick={handlePruneDryRun}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t.history.pruneRun}</span>
              </button>
            </div>
          </div>

          {prunePreview && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs dark:border-amber-800 dark:bg-amber-950/50">
              <span className="font-semibold">
                {prunePreview.count} {t.history.entriesLabel} · {t.history.pruneOlderThan}{' '}
                {pruneValue} {pruneMode === 'days' ? t.history.pruneDays : t.history.pruneSprints}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPrunePreview(null)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1 dark:border-slate-700"
                >
                  {t.app.cancel}
                </button>
                {prunePreview.count > 0 && (
                  <button
                    type="button"
                    onClick={handlePruneExecute}
                    className="rounded-lg bg-rose-600 px-3 py-1 font-semibold text-white hover:bg-rose-700"
                  >
                    {t.history.pruneConfirm} ({prunePreview.count})
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Collapsible Sprint History Entries */}
          <div className="space-y-2">
            {completed.map((sp) => {
              const snap = sp.summarySnapshot;
              const isExpanded = expandedIds.has(sp.id);
              const isConfirmingDelete = confirmDeleteId === sp.id;
              const displayName = snap?.sprintName || sp.name;
              const displayDate = snap?.completedAt || sp.completedAt || sp.endDate;
              const goalStatusLabel =
                snap?.goalAchieved === true
                  ? t.history.goalAchievedYes
                  : snap?.goalAchieved === false
                    ? t.history.goalAchievedNo
                    : snap
                      ? t.history.goalAchievedPartial
                      : null;

              return (
                <article
                  key={sp.id}
                  className="tech-card tech-interactive overflow-hidden rounded-xl"
                >
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
                    <button
                      type="button"
                      onClick={() => toggleItem(sp.id)}
                      aria-expanded={isExpanded}
                      className="group flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 text-left"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4 shrink-0 text-accent" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
                        )}
                        <span className="truncate font-semibold transition-colors group-hover:text-accent">
                          {displayName}
                        </span>
                        {snap && (
                          <span className="badge-detail shrink-0 rounded-md px-1.5 py-0.5 font-mono-tech text-[11px] font-semibold">
                            {snap.completedCount}/{snap.items.length} ✓
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-2 text-xs text-slate-500">
                        {snap && (
                          <span className="font-mono-tech hidden sm:inline">
                            {Math.round(snap.totalLoggedSeconds / 60)} {t.app.minutesShort}
                          </span>
                        )}
                        <span className="font-mono-tech">
                          {new Date(displayDate).toLocaleString()}
                        </span>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      {isConfirmingDelete ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={deletingId === sp.id}
                            onClick={() => void handleDeleteSingle(sp.id)}
                            className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                          >
                            {t.history.confirmDelete}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-slate-200 px-2 py-1 text-xs dark:border-slate-700"
                          >
                            {t.app.cancel}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(sp.id)}
                          aria-label={t.history.deleteSprint}
                          title={t.history.deleteSprint}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="space-y-3 border-t border-slate-200 px-4 py-3 dark:border-slate-800">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <span className="font-mono-tech">
                          {t.history.period}:{' '}
                          {new Date(snap?.startDate || sp.startDate).toLocaleDateString()} –{' '}
                          {new Date(snap?.endDate || sp.endDate).toLocaleDateString()}
                        </span>
                        {goalStatusLabel && (
                          <span
                            className={`rounded-full px-2.5 py-0.5 font-semibold ${
                              snap?.goalAchieved === true
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : snap?.goalAchieved === false
                                  ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {goalStatusLabel}
                          </span>
                        )}
                      </div>

                      {(snap?.goal || sp.goal) && (
                        <p className="text-sm text-slate-700 dark:text-slate-300">
                          {snap?.goal || sp.goal}
                        </p>
                      )}

                      {snap && (
                        <>
                          <div className="flex flex-wrap gap-2 text-xs font-semibold">
                            <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                              {t.history.completed}: {snap.completedCount}
                            </span>
                            <span className="rounded-full bg-blue-100 px-2.5 py-1 text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                              {t.history.carriedOver}: {snap.carriedOverCount}
                            </span>
                            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                              {t.history.returned}: {snap.returnedToBacklogCount}
                            </span>
                            <span className="rounded-full bg-indigo-100 px-2.5 py-1 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300">
                              {t.sprint.logged}: {Math.round(snap.totalLoggedSeconds / 60)}{' '}
                              {t.app.minutesShort}
                            </span>
                          </div>

                          {snap.reviewNote && (
                            <p className="whitespace-pre-line rounded-xl bg-slate-50 p-2.5 text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                              {snap.reviewNote}
                            </p>
                          )}

                          <ul className="space-y-1 text-xs">
                            {snap.items.map((item) => (
                              <li
                                key={item.workItemId}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 px-2.5 py-1.5 dark:border-slate-800"
                              >
                                <span className="font-medium">
                                  {item.title}
                                  {item.projectName ? ` (${item.projectName})` : ''}
                                </span>
                                <span className="font-mono-tech text-slate-500">
                                  {item.finalColumnName} · {item.finalDisposition} ·{' '}
                                  {Math.round(item.loggedSecondsInSprint / 60)}m
                                </span>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
