import type { Project, WorkflowColumn, WorkItemEnriched } from '@solo-sprints/shared';
import { Play, Star } from 'lucide-react';
import { useI18n } from '../i18n/index.js';

interface Props {
  columns: WorkflowColumn[];
  items: WorkItemEnriched[];
  projectsById: Map<string, Project>;
  onMoveTask: (workItemId: string, targetColumnId: string) => void;
  onOpenDetail: (id: string) => void;
  onStartFocus: (id: string) => void;
  onTogglePinToday: (item: WorkItemEnriched) => void;
}

export function SprintListView({
  columns,
  items,
  projectsById,
  onMoveTask,
  onOpenDetail,
  onStartFocus,
  onTogglePinToday,
}: Props) {
  const { t } = useI18n();

  return (
    <div className="space-y-2">
      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">
          {t.sprint.emptyColumn}
        </div>
      ) : (
        items.map((item) => {
          const project = item.projectId ? projectsById.get(item.projectId) : undefined;
          return (
            <div
              key={item.id}
              className="tech-card tech-interactive group flex flex-wrap items-center justify-between gap-2 rounded-xl p-3"
            >
              <div
                className="min-w-0 flex-1 cursor-pointer"
                onClick={() => onOpenDetail(item.id)}
              >
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {project && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 font-medium dark:bg-slate-800">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: project.color }}
                      />
                      {project.name}
                    </span>
                  )}
                  <span className="text-slate-500">
                    {item.effectiveMinutes !== null
                      ? `${item.effectiveMinutes} ${t.app.minutesShort}`
                      : t.app.unestimated}
                  </span>
                </div>
                <p className="mt-0.5 truncate font-medium transition-colors group-hover:text-accent">
                  {item.title}
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                <select
                  value={item.columnId}
                  onChange={(e) => onMoveTask(item.id, e.target.value)}
                  aria-label={t.task.column}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
                >
                  {columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => onTogglePinToday(item)}
                  aria-label={t.sprint.pinToday}
                  className={`rounded-lg p-2 ${
                    item.pinnedForToday
                      ? 'bg-amber-100 text-amber-600 dark:bg-amber-950'
                      : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Star className="h-4 w-4 fill-current" />
                </button>

                <button
                  type="button"
                  onClick={() => onStartFocus(item.id)}
                  aria-label={t.today.startFocus}
                  className="rounded-lg bg-blue-600 p-2 text-white hover:bg-blue-700"
                >
                  <Play className="h-4 w-4" />
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
