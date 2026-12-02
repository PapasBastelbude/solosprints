import React, { useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  CheckCircle2,
  Circle,
  Pencil,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type {
  PruneSidequestsResult,
  RecurrenceFrequency,
  Sidequest,
} from '@solo-sprints/shared';
import { api } from '../api/client.js';
import { GoogleCalendarButton } from '../components/GoogleCalendarButton.js';
import { useI18n } from '../i18n/index.js';
import { isoToLocalDateTimeInput, localDateTimeInputToIso } from '../utils/dates.js';

interface Props {
  sidequests: Sidequest[];
  hasGoogleConnected: boolean;
  onRefresh: () => Promise<void>;
  onToggleSidequest: (id: string) => Promise<void>;
}

const RECURRENCE_OPTIONS: readonly RecurrenceFrequency[] = [
  'none',
  'daily',
  'weekdays',
  'weekly',
  'biweekly',
  'monthly',
  'custom_days',
];

export function SidequestsPage({
  sidequests,
  hasGoogleConnected,
  onRefresh,
  onToggleSidequest,
}: Props) {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [frequency, setFrequency] = useState<RecurrenceFrequency>('none');
  const [customDays, setCustomDays] = useState('3');

  // Edit modal state
  const [editSq, setEditSq] = useState<Sidequest | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editDueAt, setEditDueAt] = useState('');
  const [editReminderAt, setEditReminderAt] = useState('');
  const [editFreq, setEditFreq] = useState<RecurrenceFrequency>('none');
  const [editCustomDays, setEditCustomDays] = useState('3');
  const [savingEdit, setSavingEdit] = useState(false);

  // Prune completed sidequests state
  const [pruneDays, setPruneDays] = useState('30');
  const [prunePreview, setPrunePreview] = useState<PruneSidequestsResult | null>(null);

  const openEditModal = (sq: Sidequest) => {
    setEditSq(sq);
    setEditTitle(sq.title);
    setEditNotes(sq.notes || '');
    setEditDueAt(isoToLocalDateTimeInput(sq.dueAt));
    setEditReminderAt(isoToLocalDateTimeInput(sq.reminderAt));
    setEditFreq(sq.recurrence?.frequency || 'none');
    setEditCustomDays(
      sq.recurrence?.intervalDays ? String(sq.recurrence.intervalDays) : '3'
    );
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const dueIso = dueAt ? localDateTimeInputToIso(dueAt) : null;
    await api.createSidequest({
      title: title.trim(),
      dueAt: dueIso,
      reminderAt: dueIso,
      recurrence:
        frequency === 'none'
          ? null
          : {
              frequency,
              intervalDays:
                frequency === 'custom_days'
                  ? Math.max(1, Number.parseInt(customDays, 10) || 1)
                  : null,
            },
    });
    setTitle('');
    setDueAt('');
    setFrequency('none');
    await onRefresh();
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editSq || !editTitle.trim() || savingEdit) return;
    setSavingEdit(true);
    try {
      await api.updateSidequest(editSq.id, {
        title: editTitle.trim(),
        notes: editNotes.trim() || null,
        dueAt: editDueAt ? localDateTimeInputToIso(editDueAt) : null,
        reminderAt: editReminderAt ? localDateTimeInputToIso(editReminderAt) : null,
        recurrence:
          editFreq === 'none'
            ? null
            : {
                frequency: editFreq,
                intervalDays:
                  editFreq === 'custom_days'
                    ? Math.max(1, Number.parseInt(editCustomDays, 10) || 1)
                    : null,
              },
      });
      setEditSq(null);
      await onRefresh();
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggle = async (id: string) => {
    await onToggleSidequest(id);
    setPrunePreview(null);
  };

  const handleConvert = async (id: string) => {
    await api.convertSidequestToTask(id);
    setPrunePreview(null);
    await onRefresh();
  };

  const handlePushGoogleTask = async (sq: Sidequest) => {
    await api.pushGoogleTask({
      title: sq.title,
      notes: sq.notes,
      dueIso: sq.dueAt,
    });
  };

  const handleDelete = async (id: string) => {
    await api.deleteSidequest(id);
    setPrunePreview(null);
    await onRefresh();
  };

  const handlePruneDryRun = async () => {
    const days = Math.max(0, Number.parseInt(pruneDays, 10) || 0);
    const res = await api.pruneSidequests({ days, dryRun: true });
    setPrunePreview(res);
  };

  const handlePruneExecute = async () => {
    const days = Math.max(0, Number.parseInt(pruneDays, 10) || 0);
    await api.pruneSidequests({ days, dryRun: false });
    setPrunePreview(null);
    await onRefresh();
  };

  const formatRecurrenceLabel = (sq: Sidequest): string => {
    if (!sq.recurrence || sq.recurrence.frequency === 'none') return '';
    const base = t.sidequests.frequencies[sq.recurrence.frequency];
    if (sq.recurrence.frequency === 'custom_days' && sq.recurrence.intervalDays) {
      return `${base} (${sq.recurrence.intervalDays}d)`;
    }
    return base;
  };

  const openList = sidequests.filter((s) => s.status === 'open');
  const doneList = sidequests.filter((s) => s.status === 'done');

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{t.sidequests.title}</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">{t.sidequests.subtitle}</p>
      </header>

      <form onSubmit={handleAdd} className="tech-card space-y-2.5 rounded-2xl p-4">
        <input
          type="text"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t.sidequests.addPlaceholder}
          className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800"
        />

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="datetime-local"
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
            aria-label={t.sidequests.dueDateTime}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          />

          <select
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as RecurrenceFrequency)}
            aria-label={t.sidequests.recurrence}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            {RECURRENCE_OPTIONS.map((f) => (
              <option key={f} value={f}>
                {t.sidequests.frequencies[f]}
              </option>
            ))}
          </select>

          {frequency === 'custom_days' && (
            <input
              type="number"
              min={1}
              value={customDays}
              onChange={(e) => setCustomDays(e.target.value)}
              aria-label={t.sidequests.intervalDays}
              className="w-16 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          )}

          <button
            type="submit"
            className="btn-accent ml-auto inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold"
          >
            <Plus className="h-4 w-4" />
            <span>{t.app.create}</span>
          </button>
        </div>
      </form>

      {/* Open Sidequests */}
      <section className="space-y-2">
        <h2 className="font-mono-tech text-xs font-bold uppercase tracking-wider text-slate-500">
          {t.sidequests.open} ({openList.length})
        </h2>
        {openList.map((sq) => {
          const recLabel = formatRecurrenceLabel(sq);
          const showReminder =
            Boolean(sq.reminderAt) && sq.reminderAt !== sq.dueAt;
          return (
            <div
              key={sq.id}
              className="tech-card tech-interactive group flex flex-wrap items-center justify-between gap-2 rounded-xl p-3.5"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleToggle(sq.id)}
                  aria-label={sq.title}
                  className="shrink-0 rounded-full p-0.5 text-slate-400 transition-colors hover:text-emerald-500"
                >
                  <Circle className="h-5 w-5" />
                </button>

                <button
                  type="button"
                  onClick={() => openEditModal(sq)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="flex items-center gap-1.5 truncate font-semibold transition-colors group-hover:text-accent">
                    <span className="truncate">{sq.title}</span>
                    <Pencil className="h-3.5 w-3.5 shrink-0 text-accent opacity-0 transition-opacity group-hover:opacity-100" />
                  </p>
                  {sq.notes && (
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {sq.notes}
                    </p>
                  )}
                  {(sq.dueAt || recLabel || showReminder) && (
                    <p className="font-mono-tech mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      {sq.dueAt && (
                        <span>
                          {t.app.due}: {new Date(sq.dueAt).toLocaleString()}
                        </span>
                      )}
                      {showReminder && sq.reminderAt && (
                        <span className="inline-flex items-center gap-1">
                          <Bell className="h-3 w-3" />
                          {new Date(sq.reminderAt).toLocaleString()}
                        </span>
                      )}
                      {recLabel && <span>· {recLabel}</span>}
                    </p>
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {sq.dueAt && (
                  <GoogleCalendarButton
                    title={`[Sidequest] ${sq.title}`}
                    startIso={sq.dueAt}
                    durationMinutes={15}
                    description={sq.notes}
                    recurrence={sq.recurrence}
                    icsDownloadUrl={`/api/v1/calendar/event.ics?type=sidequest&id=${sq.id}`}
                    hasGoogleConnected={hasGoogleConnected}
                    compact
                  />
                )}

                {hasGoogleConnected && (
                  <button
                    type="button"
                    onClick={() => handlePushGoogleTask(sq)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium dark:border-slate-700"
                  >
                    <Send className="h-3.5 w-3.5 text-blue-500" />
                    <span>Google Tasks</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => openEditModal(sq)}
                  aria-label={t.sidequests.editTitle}
                  title={t.sidequests.editTitle}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-accent dark:hover:bg-slate-800"
                >
                  <Pencil className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => handleConvert(sq.id)}
                  title={t.sidequests.convertToTask}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <ArrowUpRight className="h-3.5 w-3.5" />
                  <span>{t.sidequests.convertToTask}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleDelete(sq.id)}
                  aria-label={t.app.delete}
                  className="rounded-lg p-1.5 text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          );
        })}
      </section>

      {/* Done Sidequests + Prune older than X days */}
      <section className="space-y-2.5">
        <div className="tech-card flex flex-wrap items-center justify-between gap-2 rounded-2xl p-3">
          <h2 className="font-mono-tech text-xs font-bold uppercase tracking-wider text-slate-500">
            {t.sidequests.done} ({doneList.length})
          </h2>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-medium text-slate-500">{t.sidequests.pruneOlderThan}</span>
            <input
              type="number"
              min={0}
              value={pruneDays}
              onChange={(e) => {
                setPruneDays(e.target.value);
                setPrunePreview(null);
              }}
              aria-label={t.sidequests.pruneOlderThan}
              className="font-mono-tech w-14 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <span className="font-medium text-slate-500">{t.sidequests.pruneDays}</span>
            <button
              type="button"
              onClick={handlePruneDryRun}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t.sidequests.pruneRun}</span>
            </button>
          </div>
        </div>

        {prunePreview && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs dark:border-amber-800 dark:bg-amber-950/50">
            <span className="font-semibold">
              {prunePreview.count} {t.sidequests.entriesLabel} · {t.sidequests.pruneOlderThan}{' '}
              {pruneDays} {t.sidequests.pruneDays}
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
                  {t.sidequests.pruneConfirm} ({prunePreview.count})
                </button>
              )}
            </div>
          </div>
        )}

        {doneList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500 dark:border-slate-800">
            {t.sidequests.doneEmpty}
          </div>
        ) : (
          <div className="space-y-2">
            {doneList.map((sq) => {
              const recLabel = formatRecurrenceLabel(sq);
              return (
                <div
                  key={sq.id}
                  className="tech-card tech-interactive group flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 opacity-85"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleToggle(sq.id)}
                      aria-label={sq.title}
                      className="shrink-0 rounded-full p-0.5 text-emerald-600 hover:text-emerald-500"
                    >
                      <CheckCircle2 className="h-5 w-5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditModal(sq)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="flex items-center gap-1.5 truncate text-sm font-medium line-through transition-colors group-hover:text-accent">
                        <span className="truncate">{sq.title}</span>
                        <Pencil className="h-3 w-3 shrink-0 text-accent opacity-0 transition-opacity group-hover:opacity-100" />
                      </p>
                      {(sq.completedAt || sq.dueAt || recLabel) && (
                        <p className="font-mono-tech text-[11px] text-slate-500">
                          {sq.completedAt
                            ? new Date(sq.completedAt).toLocaleString()
                            : sq.dueAt
                              ? `${t.app.due}: ${new Date(sq.dueAt).toLocaleString()}`
                              : ''}
                          {recLabel ? ` · ${recLabel}` : ''}
                        </p>
                      )}
                    </button>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {sq.convertedWorkItemId && (
                      <span className="rounded bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                        {t.sidequests.convertedBadge}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => openEditModal(sq)}
                      aria-label={t.sidequests.editTitle}
                      title={t.sidequests.editTitle}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-accent dark:hover:bg-slate-800"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(sq.id)}
                      aria-label={t.app.delete}
                      className="rounded-lg p-1.5 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Edit Sidequest Modal */}
      {editSq && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center sm:p-4"
          onClick={() => setEditSq(null)}
        >
          <form
            onSubmit={handleSaveEdit}
            onClick={(e) => e.stopPropagation()}
            className="tech-card w-full max-w-md space-y-4 rounded-t-2xl p-5 sm:rounded-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">{t.sidequests.editTitle}</h2>
              <button
                type="button"
                onClick={() => setEditSq(null)}
                aria-label={t.app.close}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">
                  {t.task.title}
                </label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">
                  {t.sidequests.notes}
                </label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder={t.sidequests.notesPlaceholder}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-500">
                    {t.sidequests.dueDateTime}
                  </label>
                  {editDueAt && (
                    <button
                      type="button"
                      onClick={() => setEditDueAt('')}
                      className="text-[11px] font-medium text-accent hover:underline"
                    >
                      {t.sidequests.clearField}
                    </button>
                  )}
                </div>
                <input
                  type="datetime-local"
                  value={editDueAt}
                  onChange={(e) => setEditDueAt(e.target.value)}
                  aria-label={t.sidequests.dueDateTime}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-500">
                    {t.sidequests.reminderDateTime}
                  </label>
                  {editReminderAt && (
                    <button
                      type="button"
                      onClick={() => setEditReminderAt('')}
                      className="text-[11px] font-medium text-accent hover:underline"
                    >
                      {t.sidequests.clearField}
                    </button>
                  )}
                </div>
                <input
                  type="datetime-local"
                  value={editReminderAt}
                  onChange={(e) => setEditReminderAt(e.target.value)}
                  aria-label={t.sidequests.reminderDateTime}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className={editFreq === 'custom_days' ? '' : 'sm:col-span-2'}>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.sidequests.recurrence}
                  </label>
                  <select
                    value={editFreq}
                    onChange={(e) => setEditFreq(e.target.value as RecurrenceFrequency)}
                    aria-label={t.sidequests.recurrence}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  >
                    {RECURRENCE_OPTIONS.map((f) => (
                      <option key={f} value={f}>
                        {t.sidequests.frequencies[f]}
                      </option>
                    ))}
                  </select>
                </div>

                {editFreq === 'custom_days' && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-500">
                      {t.sidequests.intervalDays}
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={editCustomDays}
                      onChange={(e) => setEditCustomDays(e.target.value)}
                      aria-label={t.sidequests.intervalDays}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditSq(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium dark:border-slate-700"
              >
                {t.app.cancel}
              </button>
              <button
                type="submit"
                disabled={savingEdit || !editTitle.trim()}
                className="btn-accent rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-50"
              >
                {t.app.save}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
