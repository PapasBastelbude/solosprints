import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Project, WorkflowColumn, WorkItemEnriched } from '@solo-sprints/shared';
import { useI18n } from '../i18n/index.js';
import { TaskCard } from './TaskCard.js';

interface Props {
  columns: WorkflowColumn[];
  items: WorkItemEnriched[];
  projectsById: Map<string, Project>;
  isLandscape: boolean;
  activeColumnId: string;
  onChangeActiveColumnId: (columnId: string) => void;
  onMoveTask: (workItemId: string, targetColumnId: string) => void;
  onOpenDetail: (id: string) => void;
  onStartFocus: (id: string) => void;
  onTogglePinToday: (item: WorkItemEnriched) => void;
  onRemoveFromSprint: (id: string) => void;
}

interface DragState {
  item: WorkItemEnriched;
  x: number;
  y: number;
  hoverColumnId: string | null;
}

export function KanbanBoard({
  columns,
  items,
  projectsById,
  isLandscape,
  activeColumnId,
  onChangeActiveColumnId,
  onMoveTask,
  onOpenDetail,
  onStartFocus,
  onTogglePinToday,
  onRemoveFromSprint,
}: Props) {
  const { t } = useI18n();
  const [drag, setDrag] = useState<DragState | null>(null);
  const edgeTimerRef = useRef<number | null>(null);
  const edgeSideRef = useRef<'left' | 'right' | null>(null);
  const activeColRef = useRef(activeColumnId);
  activeColRef.current = activeColumnId;

  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const itemsByCol = useMemo(() => {
    const map = new Map<string, WorkItemEnriched[]>();
    for (const c of columns) map.set(c.id, []);
    for (const item of items) {
      const list = map.get(item.columnId);
      if (list) list.push(item);
      else if (columns[0]) map.get(columns[0].id)?.push(item);
    }
    return map;
  }, [columns, items]);

  const activeColIndex = Math.max(
    0,
    columns.findIndex((c) => c.id === activeColumnId)
  );
  const activeCol = columns[activeColIndex] || columns[0];

  const cancelDrag = () => {
    if (edgeTimerRef.current) {
      window.clearTimeout(edgeTimerRef.current);
      edgeTimerRef.current = null;
    }
    edgeSideRef.current = null;
    setDrag(null);
  };

  // Cancel active drag cleanly on orientation change / viewport switch without saving
  useEffect(() => {
    const onOrient = () => cancelDrag();
    window.addEventListener('orientationchange', onOrient);
    return () => window.removeEventListener('orientationchange', onOrient);
  }, []);

  useEffect(() => {
    cancelDrag();
  }, [isLandscape]);

  useEffect(() => {
    if (!drag) return;

    const handleMove = (e: PointerEvent) => {
      const x = e.clientX;
      const y = e.clientY;
      let hoverColumnId: string | null = activeColRef.current;

      if (isLandscape) {
        const colEls = document.querySelectorAll<HTMLElement>('[data-board-col-id]');
        colEls.forEach((el) => {
          const rect = el.getBoundingClientRect();
          if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
            hoverColumnId = el.dataset.boardColId || null;
          }
        });
      } else {
        // Portrait edge-flip zone (48px left/right)
        const vw = window.innerWidth;
        const side: 'left' | 'right' | null =
          x <= 48 ? 'left' : x >= vw - 48 ? 'right' : null;
        if (side !== edgeSideRef.current) {
          if (edgeTimerRef.current) {
            window.clearTimeout(edgeTimerRef.current);
            edgeTimerRef.current = null;
          }
          edgeSideRef.current = side;
          if (side) {
            edgeTimerRef.current = window.setTimeout(() => {
              const idx = columns.findIndex((c) => c.id === activeColRef.current);
              if (side === 'left' && idx > 0) {
                onChangeActiveColumnId(columns[idx - 1].id);
              } else if (side === 'right' && idx < columns.length - 1) {
                onChangeActiveColumnId(columns[idx + 1].id);
              }
              edgeSideRef.current = null;
              edgeTimerRef.current = null;
            }, 420);
          }
        }
        hoverColumnId = activeColRef.current;
      }

      setDrag((prev) => (prev ? { ...prev, x, y, hoverColumnId } : null));
    };

    const handleUp = () => {
      const finalTarget = isLandscape ? drag.hoverColumnId : activeColRef.current;
      const draggedItem = drag.item;
      cancelDrag();
      if (finalTarget && finalTarget !== draggedItem.columnId) {
        onMoveTask(draggedItem.id, finalTarget);
      }
    };

    const handleCancel = () => cancelDrag();

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleCancel);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleCancel);
    };
  }, [drag, isLandscape, columns, onChangeActiveColumnId, onMoveTask]);

  const startDrag = (e: React.PointerEvent, item: WorkItemEnriched) => {
    e.preventDefault();
    e.stopPropagation();
    setDrag({
      item,
      x: e.clientX,
      y: e.clientY,
      hoverColumnId: item.columnId,
    });
  };

  if (columns.length === 0) return null;

  return (
    <div className="relative">
      {/* Portrait Mode: Column Pill Strip + Single Focused Column + Swipe + Edge-Drag */}
      {!isLandscape && activeCol && (
        <div>
          <div className="no-scrollbar mb-3 flex gap-1.5 overflow-x-auto pb-1">
            {columns.map((col) => {
              const count = itemsByCol.get(col.id)?.length || 0;
              const selected = col.id === activeCol.id;
              return (
                <button
                  key={col.id}
                  type="button"
                  onClick={() => onChangeActiveColumnId(col.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
                    selected
                      ? 'btn-accent'
                      : 'tech-card text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: col.color }}
                  />
                  <span>{col.name}</span>
                  <span className="rounded-full bg-black/10 px-1.5 text-xs dark:bg-white/15">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div
            onTouchStart={(e) => {
              if (drag || e.touches.length !== 1) return;
              swipeStartRef.current = {
                x: e.touches[0].clientX,
                y: e.touches[0].clientY,
              };
            }}
            onTouchEnd={(e) => {
              if (!swipeStartRef.current || drag || e.changedTouches.length !== 1) return;
              const dx = e.changedTouches[0].clientX - swipeStartRef.current.x;
              const dy = e.changedTouches[0].clientY - swipeStartRef.current.y;
              swipeStartRef.current = null;
              if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                if (dx < 0 && activeColIndex < columns.length - 1) {
                  onChangeActiveColumnId(columns[activeColIndex + 1].id);
                } else if (dx > 0 && activeColIndex > 0) {
                  onChangeActiveColumnId(columns[activeColIndex - 1].id);
                }
              }
            }}
            className="min-h-[340px] rounded-2xl border border-slate-200 bg-slate-100/70 p-3 dark:border-slate-800 dark:bg-slate-900/50"
          >
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span
                  className="h-3 w-3 rounded-full"
                  style={{ backgroundColor: activeCol.color }}
                />
                <h2 className="font-semibold">{activeCol.name}</h2>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={activeColIndex === 0}
                  onClick={() => onChangeActiveColumnId(columns[activeColIndex - 1].id)}
                  className="rounded-lg p-1 text-slate-500 disabled:opacity-30"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={activeColIndex === columns.length - 1}
                  onClick={() => onChangeActiveColumnId(columns[activeColIndex + 1].id)}
                  className="rounded-lg p-1 text-slate-500 disabled:opacity-30"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-2.5">
              {(itemsByCol.get(activeCol.id) || []).length === 0 ? (
                <p className="py-12 text-center text-sm text-slate-500">{t.sprint.emptyColumn}</p>
              ) : (
                (itemsByCol.get(activeCol.id) || []).map((item) => (
                  <TaskCard
                    key={item.id}
                    item={item}
                    project={item.projectId ? projectsById.get(item.projectId) : undefined}
                    columns={columns}
                    isDragging={drag?.item.id === item.id}
                    onOpenDetail={onOpenDetail}
                    onMoveToColumn={onMoveTask}
                    onStartFocus={onStartFocus}
                    onTogglePinToday={onTogglePinToday}
                    onRemoveFromSprint={onRemoveFromSprint}
                    onDragHandlePointerDown={startDrag}
                  />
                ))
              )}
            </div>

            <p className="mt-3 text-center text-xs text-slate-400">
              {t.sprint.dragHintPortrait}
            </p>
          </div>

          {/* Visual Portrait Edge Drop Zones when dragging */}
          {drag && (
            <>
              {activeColIndex > 0 && (
                <div className="pointer-events-none fixed inset-y-20 left-0 z-40 flex w-12 items-center justify-center rounded-r-2xl bg-blue-600/20 text-blue-600 backdrop-blur-xs">
                  <ChevronLeft className="h-7 w-7" />
                </div>
              )}
              {activeColIndex < columns.length - 1 && (
                <div className="pointer-events-none fixed inset-y-20 right-0 z-40 flex w-12 items-center justify-center rounded-l-2xl bg-blue-600/20 text-blue-600 backdrop-blur-xs">
                  <ChevronRight className="h-7 w-7" />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Landscape Mode: Side-by-side multi-column scrollable board */}
      {isLandscape && (
        <div className="flex gap-3 overflow-x-auto pb-3">
          {columns.map((col) => {
            const colItems = itemsByCol.get(col.id) || [];
            const isDropTarget = drag && drag.hoverColumnId === col.id;
            return (
              <section
                key={col.id}
                data-board-col-id={col.id}
                className={`flex min-h-[300px] min-w-[255px] flex-1 basis-[260px] flex-col rounded-2xl border p-3 transition ${
                  isDropTarget
                    ? 'border-blue-500 bg-blue-50/70 ring-2 ring-blue-500/30 dark:bg-blue-950/30'
                    : 'border-slate-200 bg-slate-100/70 dark:border-slate-800 dark:bg-slate-900/50'
                }`}
              >
                <div className="mb-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-3 w-3 rounded-full"
                      style={{ backgroundColor: col.color }}
                    />
                    <h2 className="text-sm font-semibold">{col.name}</h2>
                  </div>
                  <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium dark:bg-slate-800">
                    {colItems.length}
                  </span>
                </div>

                <div className="flex-1 space-y-2.5">
                  {colItems.length === 0 ? (
                    <p className="py-10 text-center text-xs text-slate-400">
                      {t.sprint.emptyColumn}
                    </p>
                  ) : (
                    colItems.map((item) => (
                      <TaskCard
                        key={item.id}
                        item={item}
                        project={item.projectId ? projectsById.get(item.projectId) : undefined}
                        columns={columns}
                        isDragging={drag?.item.id === item.id}
                        onOpenDetail={onOpenDetail}
                        onMoveToColumn={onMoveTask}
                        onStartFocus={onStartFocus}
                        onTogglePinToday={onTogglePinToday}
                        onRemoveFromSprint={onRemoveFromSprint}
                        onDragHandlePointerDown={startDrag}
                      />
                    ))
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Floating Ghost Preview during Pointer Drag */}
      {drag && (
        <div
          className="pointer-events-none fixed z-50 w-60 -translate-x-1/2 -translate-y-1/2 rounded-xl border-2 border-blue-500 bg-white/95 p-3 shadow-2xl dark:bg-slate-900/95"
          style={{ left: drag.x, top: drag.y }}
        >
          <p className="truncate text-sm font-semibold">{drag.item.title}</p>
        </div>
      )}
    </div>
  );
}
