import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Clock,
  GripVertical,
  MoreVertical,
  Play,
  Star,
  Trash2,
} from 'lucide-react';
import type { Project, WorkflowColumn, WorkItemEnriched } from '@solo-sprints/shared';
import { useI18n } from '../i18n/index.js';

interface Props {
  item: WorkItemEnriched;
  project?: Project;
  columns: WorkflowColumn[];
  isDragging?: boolean;
  onOpenDetail: (id: string) => void;
  onMoveToColumn: (id: string, targetColumnId: string) => void;
  onStartFocus: (id: string) => void;
  onTogglePinToday: (item: WorkItemEnriched) => void;
  onRemoveFromSprint?: (id: string) => void;
  onDragHandlePointerDown?: (e: React.PointerEvent, item: WorkItemEnriched) => void;
}

export function TaskCard({
  item,
  project,
  columns,
  isDragging,
  onOpenDetail,
  onMoveToColumn,
  onStartFocus,
  onTogglePinToday,
  onRemoveFromSprint,
  onDragHandlePointerDown,
}: Props) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [moveSubmenuOpen, setMoveSubmenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handler = (ev: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(ev.target as Node)) {
        setMenuOpen(false);
        setMoveSubmenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [menuOpen]);

  const loggedMinutes = Math.round(item.totalLoggedSeconds / 60);

  return (
    <article
      data-task-id={item.id}
      className={`tech-card tech-interactive group relative rounded-xl p-3 transition select-none ${
        isDragging
          ? 'scale-[0.98] border-accent opacity-50 ring-2 ring-[var(--ui-primary-ring)]'
          : 'hover:border-accent'
      }`}
    >
      <div className="flex items-start gap-2">
        {onDragHandlePointerDown && (
          <button
            type="button"
            aria-label="Drag card"
            onPointerDown={(e) => onDragHandlePointerDown(e, item)}
            className="mt-0.5 shrink-0 cursor-grab touch-none rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 active:cursor-grabbing dark:hover:bg-slate-800"
          >
            <GripVertical className="h-4 w-4" />
          </button>
        )}

        <div
          className="min-w-0 flex-1 cursor-pointer"
          onClick={() => onOpenDetail(item.id)}
        >
          {/* Project & priority markers */}
          <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs">
            {project && (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: project.color }}
                />
                {project.name}
              </span>
            )}
            {item.pinnedForToday && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                <Star className="h-3 w-3 fill-current" />
              </span>
            )}
            {item.hasActiveBlocker && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 font-medium text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                <AlertTriangle className="h-3 w-3" />
                {t.backlog.blockedBadge}
              </span>
            )}
            {item.externalDependency && (
              <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2 py-0.5 font-medium text-orange-800 dark:bg-orange-950 dark:text-orange-300">
                {t.backlog.externalBadge}
              </span>
            )}
          </div>

          <h3 className="text-sm font-semibold leading-snug text-slate-900 transition-colors group-hover:text-accent dark:text-slate-100">
            {item.title}
          </h3>

          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            {item.effectiveMinutes !== null ? (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {item.size ? `${item.size} · ` : ''}
                {item.effectiveMinutes} {t.app.minutesShort}
              </span>
            ) : (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 italic text-slate-500 dark:bg-slate-800">
                {t.app.unestimated}
              </span>
            )}

            {item.complexity && (
              <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                {t.complexity[item.complexity]}
              </span>
            )}

            {loggedMinutes > 0 && (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                <Clock className="h-3 w-3" />
                {loggedMinutes}m
              </span>
            )}
          </div>
        </div>

        {/* Accessible Card Menu (works identically in Portrait & Landscape!) */}
        <div className="relative shrink-0" ref={menuRef}>
          <button
            type="button"
            aria-label={`Aktionen für ${item.title}`}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((prev) => !prev);
              setMoveSubmenuOpen(false);
            }}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <MoreVertical className="h-4 w-4" />
          </button>

          {menuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute right-0 top-8 z-30 w-60 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-800"
            >
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onStartFocus(item.id);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <Play className="h-4 w-4 text-blue-600" />
                <span>{t.today.startFocus}</span>
              </button>

              <button
                type="button"
                onClick={() => setMoveSubmenuOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <span className="flex items-center gap-2">
                  <ArrowRightLeft className="h-4 w-4 text-slate-500" />
                  <span>{t.sprint.moveToColumn}</span>
                </span>
              </button>

              {moveSubmenuOpen && (
                <div className="my-1 ml-2 space-y-0.5 border-l-2 border-slate-200 pl-2 dark:border-slate-600">
                  {columns.map((col) => (
                    <button
                      key={col.id}
                      type="button"
                      disabled={col.id === item.columnId}
                      onClick={() => {
                        setMenuOpen(false);
                        setMoveSubmenuOpen(false);
                        onMoveToColumn(item.id, col.id);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm ${
                        col.id === item.columnId
                          ? 'bg-blue-50 font-semibold text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                          : 'hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: col.color }}
                        />
                        {col.name}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onTogglePinToday(item);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <Star className="h-4 w-4 text-amber-500" />
                <span>{item.pinnedForToday ? t.sprint.unpinToday : t.sprint.pinToday}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenDetail(item.id);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <span>{t.sprint.openDetails}</span>
              </button>

              {onRemoveFromSprint && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onRemoveFromSprint(item.id);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>{t.sprint.removeFromSprint}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
