import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Plus, Sparkles, X } from 'lucide-react';
import type {
  PlanningProposal,
  SprintTemplate,
  SprintWithDetails,
} from '@solo-sprints/shared';
import { api } from '../api/client.js';
import { useI18n } from '../i18n/index.js';
import {
  addDaysYmd,
  isoToLocalYmd,
  localEndOfDayIso,
  localStartOfDayIso,
} from '../utils/dates.js';

interface Props {
  open: boolean;
  sprint: SprintWithDetails | null;
  templates: SprintTemplate[];
  hasGeminiApiKey: boolean;
  onClose: () => void;
  onApplied: () => void;
}

export function SprintPlanningModal({
  open,
  sprint,
  templates,
  hasGeminiApiKey,
  onClose,
  onApplied,
}: Props) {
  const { t, lang } = useI18n();
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [budgetHours, setBudgetHours] = useState('6');
  const [bufferMinutes, setBufferMinutes] = useState('60');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const [proposal, setProposal] = useState<PlanningProposal | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loadingProp, setLoadingProp] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !sprint) return;
    setName(sprint.name);
    setGoal(sprint.goal);
    setBudgetHours(String(Math.round((sprint.budgetMinutes / 60) * 10) / 10));
    setBufferMinutes(String(sprint.bufferMinutes));
    setStartDate(isoToLocalYmd(sprint.startDate));
    setEndDate(isoToLocalYmd(sprint.endDate));
    setProposal(null);
    setSelectedIds(new Set());
  }, [open, sprint]);

  if (!open || !sprint) return null;

  const saveSprintMeta = async () => {
    const budgetMinutes = Math.max(0, Math.round((Number.parseFloat(budgetHours) || 0) * 60));
    const buf = Math.max(0, Number.parseInt(bufferMinutes, 10) || 0);
    await api.updateSprint(sprint.id, {
      name: name.trim() || sprint.name,
      goal: goal.trim(),
      budgetMinutes,
      bufferMinutes: buf,
      startDate: startDate ? localStartOfDayIso(startDate) : sprint.startDate,
      endDate: endDate ? localEndOfDayIso(endDate) : sprint.endDate,
    });
  };

  const handleLoadTemplate = (tplId: string) => {
    const tpl = templates.find((x) => x.id === tplId);
    if (!tpl) return;
    setBudgetHours(String(Math.round((tpl.budgetMinutes / 60) * 10) / 10));
    setBufferMinutes(String(tpl.bufferMinutes));
    if (startDate) {
      setEndDate(addDaysYmd(startDate, tpl.durationDays));
    }
  };

  const handleGenerate = async (useAi: boolean) => {
    setLoadingProp(true);
    try {
      await saveSprintMeta();
      const prop = await api.getPlanningProposal(sprint.id, useAi, lang);
      setProposal(prop);
      setSelectedIds(new Set(prop.recommended.map((r) => r.workItemId)));
    } finally {
      setLoadingProp(false);
    }
  };

  const togglePick = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleApply = async () => {
    setSaving(true);
    try {
      await saveSprintMeta();
      if (selectedIds.size > 0) {
        await api.applyPlanningProposal(sprint.id, Array.from(selectedIds));
      }
      onApplied();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl dark:bg-slate-900 sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 className="text-lg font-semibold">{t.planning.title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Template + Capacity + Goal */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">
                {t.planning.loadTemplate}
              </label>
              <select
                defaultValue=""
                onChange={(e) => handleLoadTemplate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">{t.planning.loadTemplate}…</option>
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">
                {t.planning.sprintName}
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">
                {t.planning.budgetHours}
              </label>
              <input
                type="number"
                step="0.5"
                min="0"
                value={budgetHours}
                onChange={(e) => setBudgetHours(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">
                {t.planning.bufferMinutes}
              </label>
              <input
                type="number"
                min="0"
                value={bufferMinutes}
                onChange={(e) => setBufferMinutes(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">
                {t.planning.startDate}
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">
                {t.planning.endDate}
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-500">
              {t.planning.sprintGoal}
            </label>
            <input
              type="text"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={loadingProp}
              onClick={() => handleGenerate(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              <span>{t.planning.generateAi}</span>
            </button>
            <button
              type="button"
              disabled={loadingProp}
              onClick={() => handleGenerate(false)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
            >
              <span>{t.planning.generateManual}</span>
            </button>
            {!hasGeminiApiKey && (
              <span className="self-center text-xs text-slate-500">
                (Gemini Key in Einstellungen hinterlegbar – manueller Plan immer aktiv)
              </span>
            )}
          </div>

          {proposal && (
            <div className="space-y-4 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="rounded-xl bg-indigo-50 p-3 text-sm dark:bg-indigo-950/40">
                <div className="flex items-center justify-between font-semibold text-indigo-900 dark:text-indigo-200">
                  <span>
                    {proposal.mode === 'gemini' ? 'Gemini AI' : t.planning.aiSummary}
                  </span>
                  <span>
                    {t.planning.availableBudget}: {proposal.remainingAvailableMinutes}{' '}
                    {t.app.minutesShort}
                  </span>
                </div>
                <p className="mt-1 text-xs text-indigo-800 dark:text-indigo-300">
                  {proposal.summary}
                </p>
                {proposal.fallbackReason && (
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                    {proposal.fallbackReason}
                  </p>
                )}
              </div>

              {/* Recommended Picks */}
              <div>
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">
                  {t.planning.recommended} ({proposal.recommended.length})
                </h3>
                <div className="space-y-1.5">
                  {proposal.recommended.map((pick) => (
                    <label
                      key={pick.workItemId}
                      className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 p-2.5 text-sm dark:border-slate-800"
                    >
                      <input
                        type="checkbox"
                        checked={selectedIds.has(pick.workItemId)}
                        onChange={() => togglePick(pick.workItemId)}
                        className="mt-1 h-4 w-4 rounded accent-blue-600"
                      />
                      <div className="flex-1">
                        <div className="flex items-center justify-between gap-2 font-medium">
                          <span>{pick.title}</span>
                          <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">
                            {pick.effectiveMinutes} {t.app.minutesShort}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500">{pick.rationale}</p>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              {/* Unestimated */}
              {proposal.unestimated.length > 0 && (
                <div>
                  <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
                    {t.planning.unestimatedTitle} ({proposal.unestimated.length})
                  </h3>
                  <div className="space-y-1.5">
                    {proposal.unestimated.map((u) => (
                      <label
                        key={u.workItem.id}
                        className="flex cursor-pointer items-center justify-between rounded-xl border border-dashed border-slate-300 p-2.5 text-sm dark:border-slate-700"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(u.workItem.id)}
                            onChange={() => togglePick(u.workItem.id)}
                            className="h-4 w-4 rounded accent-blue-600"
                          />
                          <span>{u.workItem.title}</span>
                        </span>
                        <span className="text-xs italic text-slate-500">{t.app.unestimated}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* Needs Refinement */}
              {proposal.needsRefinement.length > 0 && (
                <div>
                  <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wide text-amber-600">
                    {t.planning.needsRefinementTitle} ({proposal.needsRefinement.length})
                  </h3>
                  <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
                    {proposal.needsRefinement.map((nr) => (
                      <li key={nr.workItem.id} className="rounded-lg bg-amber-50 px-2.5 py-1.5 dark:bg-amber-950/30">
                        {nr.workItem.title}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Excluded / Blocked */}
              {proposal.excluded.length > 0 && (
                <div>
                  <h3 className="mb-1.5 flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-rose-600">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {t.planning.excludedTitle} ({proposal.excluded.length})
                  </h3>
                  <ul className="space-y-1 text-xs">
                    {proposal.excluded.map((ex) => (
                      <li
                        key={ex.workItem.id}
                        className="rounded-lg bg-rose-50 px-2.5 py-1.5 text-rose-800 dark:bg-rose-950/30 dark:text-rose-200"
                      >
                        <span className="font-semibold">{ex.workItem.title}</span> —{' '}
                        <span>{ex.exclusionReason}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          {proposal ? (
            <button
              type="button"
              onClick={() => {
                setProposal(null);
                setSelectedIds(new Set());
              }}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium dark:border-slate-700"
            >
              {t.planning.discardProposal}
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium dark:border-slate-700"
            >
              {t.app.cancel}
            </button>
          )}

          <button
            type="button"
            disabled={saving}
            onClick={handleApply}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {selectedIds.size > 0 ? <Plus className="h-4 w-4" /> : <Check className="h-4 w-4" />}
            <span>
              {selectedIds.size > 0
                ? `${t.planning.applyProposal} (${selectedIds.size})`
                : t.app.save}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
