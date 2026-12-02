import { useEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Layers,
  ListChecks,
  Play,
  Plus,
  Rocket,
  Scissors,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Project,
  RecurrenceFrequency,
  RitualAnswer,
  RitualFieldType,
  RitualOccurrence,
  SprintWithDetails,
  TaskComplexity,
  TaskSize,
  WorkItemEnriched,
} from '@solo-sprints/shared';
import { api } from '../api/client.js';
import { useI18n } from '../i18n/index.js';

interface Props {
  occurrence: RitualOccurrence | null;
  refinementItems: WorkItemEnriched[];
  sprintItems: WorkItemEnriched[];
  activeSprint: SprintWithDetails | null;
  projects: Project[];
  hasGeminiKey: boolean;
  onClose: () => void;
  onCompleted: () => void;
  onRitualFinished?: (occurrence: RitualOccurrence) => void;
  onStartFocus: (workItemId: string) => void;
}

interface ActionFieldDraft {
  title: string;
  projectId: string;
  size: string;
  dueDate: string;
  frequency: RecurrenceFrequency;
  createdLog: string[];
}

export function RitualRunnerModal({
  occurrence,
  refinementItems,
  sprintItems,
  activeSprint,
  projects,
  hasGeminiKey,
  onClose,
  onCompleted,
  onRitualFinished,
  onStartFocus,
}: Props) {
  const { t, lang } = useI18n();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [actionDrafts, setActionDrafts] = useState<Record<string, ActionFieldDraft>>({});
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Refinement helper + split state
  const [refineIdx, setRefineIdx] = useState(0);
  const [refineAccept, setRefineAccept] = useState('');
  const [refineSize, setRefineSize] = useState<string>('');
  const [refineComplexity, setRefineComplexity] = useState<string>('');
  const [clearRefFlag, setClearRefFlag] = useState(true);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiSuggestedSubs, setAiSuggestedSubs] = useState<string[]>([]);

  const [splitOpen, setSplitOpen] = useState(false);
  const [splitRows, setSplitRows] = useState<Array<{ title: string; size: string }>>([
    { title: '', size: '' },
    { title: '', size: '' },
  ]);
  const [splitMode, setSplitMode] = useState<'keep_as_parent' | 'archive_parent'>('keep_as_parent');
  const [splitting, setSplitting] = useState(false);

  useEffect(() => {
    if (!occurrence) return;
    const init: Record<string, string> = {};
    const initActions: Record<string, ActionFieldDraft> = {};
    for (const q of occurrence.questionsSnapshot) {
      const existing = occurrence.answersSnapshot.find((a) => a.questionId === q.id);
      init[q.id] = existing?.answer || '';
      if (q.fieldType && q.fieldType !== 'text') {
        initActions[q.id] = {
          title: '',
          projectId: '',
          size: '',
          dueDate: '',
          frequency: 'none',
          createdLog: existing?.answer ? existing.answer.split('\n').filter(Boolean) : [],
        };
      }
    }
    setAnswers(init);
    setActionDrafts(initActions);
    setNotes(occurrence.notes || '');
    setRefineIdx(0);
    setSplitOpen(false);
  }, [occurrence]);

  const safeRefineIdx = Math.min(refineIdx, Math.max(0, refinementItems.length - 1));
  const currentRefItem = refinementItems[safeRefineIdx] || null;

  useEffect(() => {
    if (!currentRefItem) return;
    setRefineAccept(currentRefItem.acceptanceCriteria || '');
    setRefineSize(currentRefItem.size || '');
    setRefineComplexity(currentRefItem.complexity || '');
    setClearRefFlag(true);
    setAiSuggestedSubs([]);
    setSplitRows([
      { title: '', size: '' },
      { title: '', size: '' },
    ]);
  }, [currentRefItem?.id]);

  if (!occurrence) return null;

  const handleSaveRefinementItem = async () => {
    if (!currentRefItem) return;
    await api.updateWorkItem(currentRefItem.id, {
      acceptanceCriteria: refineAccept.trim() || null,
      size: (refineSize || null) as TaskSize | null,
      complexity: (refineComplexity || null) as TaskComplexity | null,
      needsRefinement: !clearRefFlag,
    });
    if (safeRefineIdx + 1 < refinementItems.length) {
      setRefineIdx(safeRefineIdx + 1);
    }
    onCompleted();
  };

  const handleAiRefine = async () => {
    if (!currentRefItem || aiBusy) return;
    setAiBusy(true);
    try {
      const sug = await api.suggestRefinement(currentRefItem.id, lang);
      if (sug.acceptanceCriteria) setRefineAccept(sug.acceptanceCriteria);
      setRefineSize(sug.suggestedSize);
      setRefineComplexity(sug.suggestedComplexity);
      if (sug.suggestedSubtasks && sug.suggestedSubtasks.length > 0) {
        setAiSuggestedSubs(sug.suggestedSubtasks);
      }
    } finally {
      setAiBusy(false);
    }
  };

  const handleSplitSubmit = async () => {
    if (!currentRefItem || splitting) return;
    const validSubs = splitRows
      .map((r) => ({
        title: r.title.trim(),
        size: (r.size || null) as TaskSize | null,
      }))
      .filter((r) => r.title.length > 0);
    if (validSubs.length === 0) return;

    setSplitting(true);
    try {
      await api.splitWorkItem(currentRefItem.id, {
        parentAction: splitMode,
        subtasks: validSubs,
      });
      setSplitOpen(false);
      setSplitRows([
        { title: '', size: '' },
        { title: '', size: '' },
      ]);
      onCompleted();
    } finally {
      setSplitting(false);
    }
  };

  const handleCreateFromField = async (questionId: string, fieldType: RitualFieldType) => {
    const draft = actionDrafts[questionId];
    if (!draft || !draft.title.trim()) return;
    const cleanTitle = draft.title.trim();

    if (fieldType === 'create_sidequest') {
      await api.createSidequest({
        title: cleanTitle,
        dueAt: draft.dueDate ? new Date(`${draft.dueDate}T12:00:00`).toISOString() : null,
        reminderAt: draft.dueDate ? new Date(`${draft.dueDate}T12:00:00`).toISOString() : null,
        recurrence: draft.frequency === 'none' ? null : { frequency: draft.frequency },
      });
    } else {
      const created = await api.createWorkItem({
        title: cleanTitle,
        projectId: draft.projectId || null,
        size: (draft.size || null) as TaskSize | null,
        needsRefinement: fieldType === 'create_backlog_ticket',
      });
      if (fieldType === 'create_sprint_ticket' && activeSprint) {
        await api.addSprintItem(activeSprint.id, created.id, 'mid_sprint');
      }
    }

    const updatedLog = [...draft.createdLog, `✓ ${cleanTitle}`];
    setActionDrafts((prev) => ({
      ...prev,
      [questionId]: {
        ...draft,
        title: '',
        createdLog: updatedLog,
      },
    }));
    setAnswers((prev) => ({
      ...prev,
      [questionId]: updatedLog.join('\n'),
    }));
    onCompleted();
  };

  const handleComplete = async () => {
    setSaving(true);
    try {
      const payloadAnswers: RitualAnswer[] = occurrence.questionsSnapshot.map((q) => ({
        questionId: q.id,
        promptSnapshot: lang === 'en' ? q.promptEn : q.promptDe,
        answer: answers[q.id] || '',
      }));
      await api.completeRitualOccurrence(occurrence.id, {
        answers: payloadAnswers,
        notes: notes.trim() || null,
      });
      onRitualFinished?.(occurrence);
      onCompleted();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="tech-card flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <span className="font-mono-tech text-[11px] font-semibold uppercase tracking-wider text-accent">
              {t.rituals.types[occurrence.type]}
            </span>
            <h2 className="text-lg font-bold">{occurrence.title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Dynamic Fields from Template Snapshot */}
          {occurrence.questionsSnapshot.map((q) => {
            const prompt = lang === 'en' ? q.promptEn : q.promptDe;
            const ft: RitualFieldType = q.fieldType || 'text';

            if (ft === 'text') {
              return (
                <div key={q.id}>
                  <label className="mb-1 block text-sm font-medium">{prompt}</label>
                  <textarea
                    rows={2}
                    value={answers[q.id] || ''}
                    onChange={(e) =>
                      setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                    }
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              );
            }

            const draft = actionDrafts[q.id] || {
              title: '',
              projectId: '',
              size: '',
              dueDate: '',
              frequency: 'none' as RecurrenceFrequency,
              createdLog: [],
            };

            return (
              <div
                key={q.id}
                className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700/70 dark:bg-slate-800/50"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    {ft === 'create_sprint_ticket' && <Rocket className="h-3.5 w-3.5 text-accent" />}
                    {ft === 'create_backlog_ticket' && <Layers className="h-3.5 w-3.5 text-detail" />}
                    {ft === 'create_sidequest' && <ListChecks className="h-3.5 w-3.5 text-emerald-500" />}
                    <span>{prompt}</span>
                  </span>
                  <span className="font-mono-tech text-[10px] uppercase text-slate-400">
                    {t.rituals.fieldTypes[ft]}
                  </span>
                </div>

                {ft === 'create_sprint_ticket' && !activeSprint && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400">
                    {t.today.noActiveSprint} (Wird im Backlog angelegt)
                  </p>
                )}

                <div className="flex flex-wrap gap-1.5">
                  <input
                    type="text"
                    value={draft.title}
                    onChange={(e) =>
                      setActionDrafts((prev) => ({
                        ...prev,
                        [q.id]: { ...draft, title: e.target.value },
                      }))
                    }
                    placeholder={t.task.title}
                    className="min-w-[160px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                  />

                  {ft !== 'create_sidequest' ? (
                    <>
                      <select
                        value={draft.projectId}
                        onChange={(e) =>
                          setActionDrafts((prev) => ({
                            ...prev,
                            [q.id]: { ...draft, projectId: e.target.value },
                          }))
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      >
                        <option value="">{t.app.noProjectInbox}</option>
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={draft.size}
                        onChange={(e) =>
                          setActionDrafts((prev) => ({
                            ...prev,
                            [q.id]: { ...draft, size: e.target.value },
                          }))
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      >
                        <option value="">—</option>
                        {['XS', 'S', 'M', 'L', 'XL'].map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </>
                  ) : (
                    <>
                      <input
                        type="date"
                        value={draft.dueDate}
                        onChange={(e) =>
                          setActionDrafts((prev) => ({
                            ...prev,
                            [q.id]: { ...draft, dueDate: e.target.value },
                          }))
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                      <select
                        value={draft.frequency}
                        onChange={(e) =>
                          setActionDrafts((prev) => ({
                            ...prev,
                            [q.id]: {
                              ...draft,
                              frequency: e.target.value as RecurrenceFrequency,
                            },
                          }))
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      >
                        {(['none', 'daily', 'weekdays', 'weekly', 'monthly'] as const).map((f) => (
                          <option key={f} value={f}>
                            {t.sidequests.frequencies[f]}
                          </option>
                        ))}
                      </select>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleCreateFromField(q.id, ft)}
                    className="btn-accent inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t.app.create}</span>
                  </button>
                </div>

                {draft.createdLog.length > 0 && (
                  <ul className="space-y-0.5 text-xs text-emerald-600 dark:text-emerald-400">
                    {draft.createdLog.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}

          {/* Daily Quick Pin & Focus */}
          {occurrence.type === 'daily' && sprintItems.length > 0 && (
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <p className="mb-2 text-xs font-semibold text-slate-500">
                {t.today.pinnedAndInProgress}
              </p>
              <div className="space-y-1.5">
                {sprintItems.slice(0, 5).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs dark:bg-slate-800"
                  >
                    <span className="truncate font-medium">{item.title}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={async () => {
                          await api.updateWorkItem(item.id, {
                            pinnedForToday: !item.pinnedForToday,
                          });
                          onCompleted();
                        }}
                        className={`rounded p-1 ${
                          item.pinnedForToday ? 'text-amber-500' : 'text-slate-400'
                        }`}
                      >
                        <Star className="h-3.5 w-3.5 fill-current" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onStartFocus(item.id);
                        }}
                        className="btn-accent inline-flex items-center gap-1 rounded px-2 py-1"
                      >
                        <Play className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Refinement Ticket Stepper + Task Splitting */}
          {occurrence.type === 'refinement' && currentRefItem && (
            <div className="space-y-2.5 rounded-xl border border-accent/30 bg-[var(--ui-primary-soft)] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeRefineIdx === 0}
                    onClick={() => setRefineIdx((i) => Math.max(0, i - 1))}
                    className="rounded p-1 hover:bg-white/60 disabled:opacity-30 dark:hover:bg-slate-800"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="font-mono-tech">
                    Ticket {safeRefineIdx + 1} / {refinementItems.length}
                  </span>
                  <button
                    type="button"
                    disabled={safeRefineIdx >= refinementItems.length - 1}
                    onClick={() =>
                      setRefineIdx((i) => Math.min(refinementItems.length - 1, i + 1))
                    }
                    className="rounded p-1 hover:bg-white/60 disabled:opacity-30 dark:hover:bg-slate-800"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSplitOpen((v) => !v)}
                    className="badge-detail inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold"
                  >
                    <Scissors className="h-3.5 w-3.5" />
                    <span>{t.rituals.splitTitle}</span>
                  </button>

                  {hasGeminiKey && (
                    <button
                      type="button"
                      disabled={aiBusy}
                      onClick={handleAiRefine}
                      className="btn-accent inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{t.rituals.aiRefineHint}</span>
                    </button>
                  )}
                </div>
              </div>

              <p className="font-semibold">{currentRefItem.title}</p>

              {aiSuggestedSubs.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSplitRows(aiSuggestedSubs.map((s) => ({ title: s, size: '' })));
                    setSplitOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>
                    {t.rituals.splitApplyAi} ({aiSuggestedSubs.length})
                  </span>
                </button>
              )}

              {splitOpen ? (
                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                  <div className="space-y-1.5">
                    {splitRows.map((row, rIdx) => (
                      <div key={rIdx} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={row.title}
                          onChange={(e) =>
                            setSplitRows((prev) =>
                              prev.map((x, i) => (i === rIdx ? { ...x, title: e.target.value } : x))
                            )
                          }
                          placeholder={`Teil-Task ${rIdx + 1}…`}
                          className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                        />
                        <select
                          value={row.size}
                          onChange={(e) =>
                            setSplitRows((prev) =>
                              prev.map((x, i) => (i === rIdx ? { ...x, size: e.target.value } : x))
                            )
                          }
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                        >
                          <option value="">—</option>
                          {['XS', 'S', 'M', 'L', 'XL'].map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                        {splitRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setSplitRows((prev) => prev.filter((_, i) => i !== rIdx))
                            }
                            className="p-1 text-slate-400 hover:text-rose-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setSplitRows((prev) => [...prev, { title: '', size: '' }])}
                    className="text-xs font-semibold text-accent"
                  >
                    {t.rituals.splitAddRow}
                  </button>

                  <div className="space-y-1 text-xs">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        checked={splitMode === 'keep_as_parent'}
                        onChange={() => setSplitMode('keep_as_parent')}
                      />
                      <span>{t.rituals.splitKeepParent}</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        checked={splitMode === 'archive_parent'}
                        onChange={() => setSplitMode('archive_parent')}
                      />
                      <span>{t.rituals.splitArchiveParent}</span>
                    </label>
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setSplitOpen(false)}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700"
                    >
                      {t.app.cancel}
                    </button>
                    <button
                      type="button"
                      disabled={splitting || splitRows.every((r) => !r.title.trim())}
                      onClick={handleSplitSubmit}
                      className="btn-accent inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                    >
                      <Scissors className="h-3.5 w-3.5" />
                      <span>{t.rituals.splitSubmit}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <textarea
                    rows={2}
                    value={refineAccept}
                    onChange={(e) => setRefineAccept(e.target.value)}
                    placeholder={t.task.acceptanceCriteria}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={refineSize}
                      onChange={(e) => setRefineSize(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="">{t.task.size}…</option>
                      {['XS', 'S', 'M', 'L', 'XL'].map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    <select
                      value={refineComplexity}
                      onChange={(e) => setRefineComplexity(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="">{t.task.complexity}…</option>
                      {(['easy', 'moderate', 'challenging', 'hard', 'genius'] as const).map(
                        (c) => (
                          <option key={c} value={c}>
                            {t.complexity[c]}
                          </option>
                        )
                      )}
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={clearRefFlag}
                        onChange={(e) => setClearRefFlag(e.target.checked)}
                      />
                      <span>{t.rituals.markRefined}</span>
                    </label>
                    <button
                      type="button"
                      onClick={handleSaveRefinementItem}
                      className="btn-accent rounded-lg px-3 py-1.5 text-xs font-semibold"
                    >
                      {t.app.save}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-500">
              {t.task.note}
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium dark:border-slate-700"
          >
            {t.app.cancel}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleComplete}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Check className="h-4 w-4" />
            <span>{t.rituals.completeRitual}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
