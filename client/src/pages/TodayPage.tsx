import { useMemo, useState } from 'react';
import {
  CalendarCheck,
  CheckCircle2,
  Dices,
  Eye,
  EyeOff,
  Play,
  Sparkles,
  Star,
} from 'lucide-react';
import type {
  FocusSessionDetail,
  Project,
  RitualOccurrence,
  Sidequest,
  SprintWithDetails,
  WorkflowColumn,
  WorkItemEnriched,
} from '@solo-sprints/shared';
import { TodayWheelModal, type WheelCandidate } from '../components/TodayWheelModal.js';
import { formatDurationHms, useFocusTimer } from '../hooks/useFocusTimer.js';
import { useI18n } from '../i18n/index.js';

interface Props {
  activeFocus: FocusSessionDetail | null;
  activeSprint: SprintWithDetails | null;
  columns: WorkflowColumn[];
  projectsById: Map<string, Project>;
  ritualOccurrences: RitualOccurrence[];
  sidequests: Sidequest[];
  onOpenFocusOverlay: () => void;
  onStartFocus: (workItemId: string) => void;
  onOpenDetail: (workItemId: string) => void;
  onStartRitual: (occ: RitualOccurrence) => void;
  onToggleSidequest: (id: string) => void;
  onCompleteTask?: (workItemId: string) => void;
  onGoToSprint: () => void;
}

function getLocalTodayBounds(): { startMs: number; endMs: number; dateKey: string } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  return { startMs: start.getTime(), endMs: end.getTime(), dateKey };
}

export function TodayPage({
  activeFocus,
  activeSprint,
  columns,
  projectsById,
  ritualOccurrences,
  sidequests,
  onOpenFocusOverlay,
  onStartFocus,
  onOpenDetail,
  onStartRitual,
  onToggleSidequest,
  onCompleteTask,
  onGoToSprint,
}: Props) {
  const { t } = useI18n();
  const focusSeconds = useFocusTimer(activeFocus);
  const { startMs, endMs, dateKey } = getLocalTodayBounds();

  const [hideAllPast, setHideAllPast] = useState<boolean>(
    () => localStorage.getItem('solo_sprints_hide_past_today') === 'true'
  );
  const [wheelOpen, setWheelOpen] = useState(false);
  const [hiddenItemIds, setHiddenItemIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(`solo_sprints_hidden_overdue_${dateKey}`);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const toggleHideAllPast = () => {
    setHideAllPast((prev) => {
      const next = !prev;
      localStorage.setItem('solo_sprints_hide_past_today', String(next));
      return next;
    });
  };

  const hideSingleOverdue = (id: string) => {
    setHiddenItemIds((prev) => {
      const next = prev.includes(id) ? prev : [...prev, id];
      localStorage.setItem(`solo_sprints_hidden_overdue_${dateKey}`, JSON.stringify(next));
      return next;
    });
  };

  const restoreHidden = () => {
    setHiddenItemIds([]);
    localStorage.removeItem(`solo_sprints_hidden_overdue_${dateKey}`);
  };

  const colMap = new Map(columns.map((c) => [c.id, c]));
  const openSprintItems = (activeSprint?.items || []).filter(
    (item) => colMap.get(item.columnId)?.category !== 'done'
  );

  const primaryItems = openSprintItems.filter(
    (item) => item.pinnedForToday || colMap.get(item.columnId)?.category === 'in_progress'
  );
  const secondaryItems = openSprintItems.filter(
    (item) => !primaryItems.some((p) => p.id === item.id)
  );

  // Strict Today + Past filter (NEVER future dates!)
  const eligibleRituals = ritualOccurrences.filter((o) => {
    if (o.status !== 'scheduled') return false;
    const ms = Date.parse(o.scheduledAt);
    return !Number.isNaN(ms) && ms <= endMs;
  });

  const pastRitualCount = eligibleRituals.filter(
    (o) => Date.parse(o.scheduledAt) < startMs
  ).length;

  const visibleRituals = eligibleRituals.filter((o) => {
    const isPast = Date.parse(o.scheduledAt) < startMs;
    if (isPast && (hideAllPast || hiddenItemIds.includes(`r:${o.id}`))) return false;
    return true;
  });

  const eligibleSidequests = sidequests.filter((sq) => {
    if (sq.status !== 'open') return false;
    if (!sq.dueAt) return true;
    const ms = Date.parse(sq.dueAt);
    return !Number.isNaN(ms) && ms <= endMs;
  });

  const pastSidequestCount = eligibleSidequests.filter(
    (sq) => sq.dueAt && Date.parse(sq.dueAt) < startMs
  ).length;

  const visibleSidequests = eligibleSidequests.filter((sq) => {
    const isPast = Boolean(sq.dueAt && Date.parse(sq.dueAt) < startMs);
    if (isPast && (hideAllPast || hiddenItemIds.includes(`sq:${sq.id}`))) return false;
    return true;
  });

  const totalPastCount = pastRitualCount + pastSidequestCount;

  const wheelCandidates = useMemo<WheelCandidate[]>(() => {
    const orderedTasks = [...primaryItems, ...secondaryItems].map<WheelCandidate>((item) => {
      const proj = item.projectId ? projectsById.get(item.projectId) : undefined;
      const col = colMap.get(item.columnId);
      const parts = [proj?.name, col?.name].filter(Boolean);
      return {
        key: `task:${item.id}`,
        kind: 'task',
        title: item.title,
        subtitle: parts.length > 0 ? parts.join(' · ') : undefined,
        badgeColor: proj?.color,
        workItemId: item.id,
      };
    });

    const ritualItems = visibleRituals.map<WheelCandidate>((occ) => ({
      key: `ritual:${occ.id}`,
      kind: 'ritual',
      title: occ.title,
      subtitle: `${occ.durationMinutes} ${t.app.minutesShort}`,
      occurrence: occ,
    }));

    const sidequestItems = visibleSidequests.map<WheelCandidate>((sq) => ({
      key: `sidequest:${sq.id}`,
      kind: 'sidequest',
      title: sq.title,
      subtitle: sq.dueAt ? `${t.app.due}: ${new Date(sq.dueAt).toLocaleDateString()}` : undefined,
      sidequestId: sq.id,
    }));

    return [...orderedTasks, ...ritualItems, ...sidequestItems];
  }, [
    primaryItems,
    secondaryItems,
    visibleRituals,
    visibleSidequests,
    projectsById,
    columns,
    t.app.minutesShort,
    t.app.due,
  ]);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t.today.title}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">{t.today.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {totalPastCount > 0 && (
            <button
              type="button"
              onClick={toggleHideAllPast}
              className="tech-card inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-600 hover:border-accent dark:text-slate-300"
            >
              {hideAllPast ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              <span>
                {hideAllPast ? t.today.showPast : t.today.hidePast} ({totalPastCount})
              </span>
            </button>
          )}
          {hiddenItemIds.length > 0 && (
            <button
              type="button"
              onClick={restoreHidden}
              className="text-xs font-medium text-accent underline-offset-2 hover:underline"
            >
              {t.today.resetHidden} ({hiddenItemIds.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setWheelOpen(true)}
            className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold shadow-sm"
          >
            <Dices className="h-3.5 w-3.5" />
            <span>{t.today.wheelButton}</span>
          </button>
        </div>
      </header>

      {/* Active Focus Hero Card */}
      {activeFocus && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 shadow-lg"
          style={{
            background:
              'linear-gradient(135deg, var(--ui-surface-card), color-mix(in srgb, var(--ui-primary) 26%, var(--ui-surface)))',
            color: '#ffffff',
            border: '1px solid var(--ui-primary-ring)',
          }}
        >
          <div>
            <span className="font-mono-tech text-[11px] font-semibold uppercase tracking-wider text-detail">
              {t.today.activeFocusBanner} ·{' '}
              {activeFocus.status === 'paused' ? t.today.paused : t.today.running}
            </span>
            <h2 className="mt-0.5 text-lg font-bold">{activeFocus.workItemTitle}</h2>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono-tech text-2xl font-bold">
              {formatDurationHms(focusSeconds)}
            </span>
            <button
              type="button"
              onClick={onOpenFocusOverlay}
              className="btn-detail rounded-xl px-4 py-2 text-sm font-semibold"
            >
              {t.today.resumeFocus}
            </button>
          </div>
        </div>
      )}

      {/* Active Sprint Tasks */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-mono-tech text-xs font-bold uppercase tracking-wider text-slate-500">
            {t.today.pinnedAndInProgress}
          </h2>
          {activeSprint && (
            <button
              type="button"
              onClick={onGoToSprint}
              className="text-xs font-semibold text-accent hover:underline"
            >
              {activeSprint.name} →
            </button>
          )}
        </div>

        {!activeSprint ? (
          <div className="tech-card rounded-2xl p-6 text-center">
            <p className="mb-3 text-sm text-slate-500">{t.today.noActiveSprint}</p>
            <button
              type="button"
              onClick={onGoToSprint}
              className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold"
            >
              <Sparkles className="h-4 w-4" />
              <span>{t.today.planOrStartSprint}</span>
            </button>
          </div>
        ) : primaryItems.length === 0 && secondaryItems.length === 0 ? (
          <p className="tech-card rounded-2xl p-5 text-sm text-slate-500">{t.today.emptyToday}</p>
        ) : (
          <div className="space-y-2">
            {(primaryItems.length > 0 ? primaryItems : secondaryItems).map((item) => {
              const proj = item.projectId ? projectsById.get(item.projectId) : undefined;
              const col = colMap.get(item.columnId);
              return (
                <TodayTaskRow
                  key={item.id}
                  item={item}
                  project={proj}
                  columnName={col?.name}
                  onOpenDetail={onOpenDetail}
                  onStartFocus={onStartFocus}
                  onCompleteTask={onCompleteTask}
                />
              );
            })}
          </div>
        )}

        {primaryItems.length > 0 && secondaryItems.length > 0 && (
          <div className="pt-2">
            <h3 className="font-mono-tech mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              {t.today.activeSprintPool}
            </h3>
            <div className="space-y-2">
              {secondaryItems.map((item) => (
                <TodayTaskRow
                  key={item.id}
                  item={item}
                  project={item.projectId ? projectsById.get(item.projectId) : undefined}
                  columnName={colMap.get(item.columnId)?.name}
                  onOpenDetail={onOpenDetail}
                  onStartFocus={onStartFocus}
                  onCompleteTask={onCompleteTask}
                />
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Rituals Today & Overdue */}
      {visibleRituals.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="font-mono-tech text-xs font-bold uppercase tracking-wider text-slate-500">
            {t.today.ritualsDue}
          </h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {visibleRituals.map((occ) => {
              const isPast = Date.parse(occ.scheduledAt) < startMs;
              return (
                <div
                  key={occ.id}
                  className="tech-card flex items-center justify-between gap-2 rounded-xl p-3"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <CalendarCheck className="h-5 w-5 shrink-0 text-detail" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-semibold">{occ.title}</p>
                        {isPast && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                            {t.today.overdueBadge}
                          </span>
                        )}
                      </div>
                      <p className="font-mono-tech text-xs text-slate-500">
                        {new Date(occ.scheduledAt).toLocaleDateString()} · {occ.durationMinutes}{' '}
                        {t.app.minutesShort}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {isPast && (
                      <button
                        type="button"
                        onClick={() => hideSingleOverdue(`r:${occ.id}`)}
                        title={t.today.hideItem}
                        className="rounded-lg px-2 py-1.5 text-xs text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                      >
                        <EyeOff className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onStartRitual(occ)}
                      className="btn-accent rounded-xl px-3 py-1.5 text-xs font-semibold"
                    >
                      {t.today.startRitual}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Sidequests Today & Overdue */}
      {visibleSidequests.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="font-mono-tech text-xs font-bold uppercase tracking-wider text-slate-500">
            {t.today.sidequestsDue}
          </h2>
          <div className="space-y-2">
            {visibleSidequests.map((sq) => {
              const isPast = Boolean(sq.dueAt && Date.parse(sq.dueAt) < startMs);
              return (
                <div
                  key={sq.id}
                  className="tech-card tech-interactive group flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5"
                >
                  <button
                    type="button"
                    onClick={() => onToggleSidequest(sq.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-slate-400 transition-colors group-hover:text-emerald-500" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-medium transition-colors group-hover:text-accent">
                          {sq.title}
                        </p>
                        {isPast && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                            {t.today.overdueBadge}
                          </span>
                        )}
                      </div>
                      {sq.dueAt && (
                        <p className="font-mono-tech text-xs text-slate-500">
                          {t.app.due}: {new Date(sq.dueAt).toLocaleDateString()}
                        </p>
                      )}
                    </div>
                  </button>
                  {isPast && (
                    <button
                      type="button"
                      onClick={() => hideSingleOverdue(`sq:${sq.id}`)}
                      title={t.today.hideItem}
                      className="rounded-lg px-2 py-1.5 text-xs text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                    >
                      <EyeOff className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <TodayWheelModal
        open={wheelOpen}
        candidates={wheelCandidates}
        onClose={() => setWheelOpen(false)}
        onStartFocus={onStartFocus}
        onOpenDetail={onOpenDetail}
        onStartRitual={onStartRitual}
        onToggleSidequest={onToggleSidequest}
      />
    </div>
  );
}

function TodayTaskRow({
  item,
  project,
  columnName,
  onOpenDetail,
  onStartFocus,
  onCompleteTask,
}: {
  item: WorkItemEnriched;
  project?: Project;
  columnName?: string;
  onOpenDetail: (id: string) => void;
  onStartFocus: (id: string) => void;
  onCompleteTask?: (id: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="tech-card tech-interactive group flex items-center justify-between gap-2.5 rounded-xl p-3.5 hover:border-accent">
      {onCompleteTask && (
        <button
          type="button"
          onClick={() => onCompleteTask(item.id)}
          aria-label={`${t.today.markTaskDone}: ${item.title}`}
          title={t.today.markTaskDone}
          className="shrink-0 rounded-full p-1 text-slate-400 transition-colors hover:bg-emerald-500/10 hover:text-emerald-500"
        >
          <CheckCircle2 className="h-5 w-5" />
        </button>
      )}
      <div className="min-w-0 flex-1 cursor-pointer" onClick={() => onOpenDetail(item.id)}>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {project && (
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 font-medium dark:bg-slate-800">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: project.color }} />
              {project.name}
            </span>
          )}
          {columnName && (
            <span className="font-mono-tech rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {columnName}
            </span>
          )}
          {item.pinnedForToday && <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />}
        </div>
        <p className="mt-1 truncate font-semibold transition-colors group-hover:text-accent">
          {item.title}
        </p>
      </div>

      <button
        type="button"
        onClick={() => onStartFocus(item.id)}
        className="btn-accent inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
      >
        <Play className="h-3.5 w-3.5 fill-current" />
        <span>{t.today.startFocus}</span>
      </button>
    </div>
  );
}
