import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import type { ColumnCategory, WorkflowColumn } from '@solo-sprints/shared';
import { api, ApiError } from '../api/client.js';
import { useI18n } from '../i18n/index.js';

interface Props {
  open: boolean;
  columns: WorkflowColumn[];
  onClose: () => void;
  onUpdated: () => void;
}

export function ColumnManagerModal({ open, columns, onClose, onUpdated }: Props) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ColumnCategory>('open');
  const [color, setColor] = useState('#3b82f6');
  const [deleteTargetCol, setDeleteTargetCol] = useState<{
    colId: string;
    taskCount: number;
    targetId: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await api.createColumn({ name: name.trim(), category, color });
    setName('');
    onUpdated();
  };

  const handleRename = async (col: WorkflowColumn, newName: string) => {
    if (!newName.trim() || newName === col.name) return;
    await api.updateColumn(col.id, { name: newName.trim() });
    onUpdated();
  };

  const handleCategoryChange = async (col: WorkflowColumn, cat: ColumnCategory) => {
    await api.updateColumn(col.id, { category: cat });
    onUpdated();
  };

  const handleMoveOrder = async (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= columns.length) return;
    const reordered = [...columns];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);
    await api.reorderColumns(reordered.map((c) => c.id));
    onUpdated();
  };

  const handleDelete = async (colId: string, targetColumnId?: string) => {
    setError(null);
    try {
      await api.deleteColumn(colId, targetColumnId);
      setDeleteTargetCol(null);
      onUpdated();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'COLUMN_OCCUPIED') {
        const fallbackTarget = columns.find((c) => c.id !== colId)?.id || '';
        const details = err.details as { taskCount?: number } | undefined;
        setDeleteTargetCol({
          colId,
          taskCount: details?.taskCount ?? 1,
          targetId: fallbackTarget,
        });
      } else {
        setError(err instanceof Error ? err.message : 'Delete failed');
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90dvh] w-full max-w-lg flex-col rounded-t-2xl bg-white p-5 shadow-2xl dark:bg-slate-900 sm:rounded-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t.sprint.columnsButton}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-200">
            {error}
          </div>
        )}

        <div className="flex-1 space-y-2 overflow-y-auto">
          {columns.map((col, idx) => (
            <div
              key={col.id}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 p-2.5 dark:border-slate-800"
            >
              <input
                type="text"
                defaultValue={col.name}
                onBlur={(e) => handleRename(col, e.target.value)}
                className="min-w-[120px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm font-medium dark:border-slate-700 dark:bg-slate-800"
              />
              <select
                value={col.category}
                onChange={(e) => handleCategoryChange(col, e.target.value as ColumnCategory)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="open">Offen / Open</option>
                <option value="in_progress">In Arbeit</option>
                <option value="done">Erledigt / Done</option>
              </select>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => handleMoveOrder(idx, -1)}
                  className="rounded p-1.5 text-slate-500 disabled:opacity-30"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={idx === columns.length - 1}
                  onClick={() => handleMoveOrder(idx, 1)}
                  className="rounded p-1.5 text-slate-500 disabled:opacity-30"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={columns.length <= 1}
                  onClick={() => handleDelete(col.id)}
                  className="rounded p-1.5 text-rose-600 disabled:opacity-30"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}

          {deleteTargetCol && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40">
              <p className="mb-2 text-sm font-medium">
                Zielspalte für {deleteTargetCol.taskCount} bestehende Tasks wählen:
              </p>
              <div className="flex gap-2">
                <select
                  value={deleteTargetCol.targetId}
                  onChange={(e) =>
                    setDeleteTargetCol({ ...deleteTargetCol, targetId: e.target.value })
                  }
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                >
                  {columns
                    .filter((c) => c.id !== deleteTargetCol.colId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  onClick={() => handleDelete(deleteTargetCol.colId, deleteTargetCol.targetId)}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white"
                >
                  {t.app.delete}
                </button>
              </div>
            </div>
          )}
        </div>

        <form onSubmit={handleAdd} className="mt-4 flex flex-wrap gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Neue Spalte…"
            className="min-w-[140px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as ColumnCategory)}
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="open">Offen</option>
            <option value="in_progress">In Arbeit</option>
            <option value="done">Erledigt</option>
          </select>
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            className="h-9 w-9 rounded-lg border border-slate-200 bg-transparent p-0.5 dark:border-slate-700"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" />
            <span>{t.app.create}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
