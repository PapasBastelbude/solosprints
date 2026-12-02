import React, { useEffect, useState } from 'react';
import {
  Clock,
  Link2,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  GoalWithMilestones,
  MilestoneWithProgress,
  Project,
  RelationType,
  Tag,
  TaskComplexity,
  TaskSize,
  WorkflowColumn,
  WorkItemDetail,
  WorkItemEnriched,
} from '@solo-sprints/shared';
import { api, ApiError } from '../api/client.js';
import { useI18n } from '../i18n/index.js';
import { MilestoneOptions } from './MilestoneOptions.js';
import type { QuickCaptureDraft } from './QuickCaptureModal.js';

interface Props {
  workItemId: string | null;
  createDraft?: QuickCaptureDraft | null;
  projects: Project[];
  columns: WorkflowColumn[];
  tags: Tag[];
  goals: GoalWithMilestones[];
  milestones: MilestoneWithProgress[];
  allItems: WorkItemEnriched[];
  onClose: () => void;
  onUpdated: () => void;
  onTaskCompleted?: (info: { id?: string; title: string; milestoneId: string | null }) => void;
  onStartFocus: (workItemId: string) => void;
}

const SIZES: TaskSize[] = ['XS', 'S', 'M', 'L', 'XL'];
const COMPLEXITIES: TaskComplexity[] = [
  'easy',
  'moderate',
  'challenging',
  'hard',
  'genius',
];

export function TaskDetailSheet({
  workItemId,
  createDraft = null,
  projects,
  columns,
  tags,
  goals,
  milestones,
  allItems,
  onClose,
  onUpdated,
  onTaskCompleted,
  onStartFocus,
}: Props) {
  const { t } = useI18n();
  const [detail, setDetail] = useState<WorkItemDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Editable form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [acceptanceCriteria, setAcceptanceCriteria] = useState('');
  const [projectId, setProjectId] = useState('');
  const [columnId, setColumnId] = useState('');
  const [size, setSize] = useState<string>('');
  const [complexity, setComplexity] = useState<string>('');
  const [remainingMinutes, setRemainingMinutes] = useState<string>('');
  const [dueDate, setDueDate] = useState('');
  const [milestoneId, setMilestoneId] = useState('');
  const [externalDep, setExternalDep] = useState('');
  const [externalDepDate, setExternalDepDate] = useState('');
  const [needsRefinement, setNeedsRefinement] = useState(false);
  const [pinnedForToday, setPinnedForToday] = useState(false);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);

  // Relations & manual time entry
  const [relTargetId, setRelTargetId] = useState('');
  const [relType, setRelType] = useState<RelationType>('blocks');
  const [manualMins, setManualMins] = useState('15');
  const [manualNote, setManualNote] = useState('');

  const loadDetail = async (id: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const d = await api.getWorkItemDetail(id);
      setDetail(d);
      setTitle(d.title);
      setDescription(d.description || '');
      setAcceptanceCriteria(d.acceptanceCriteria || '');
      setProjectId(d.projectId || '');
      setColumnId(d.columnId);
      setSize(d.size || '');
      setComplexity(d.complexity || '');
      setRemainingMinutes(d.remainingMinutes !== null ? String(d.remainingMinutes) : '');
      setDueDate(d.dueDate ? d.dueDate.slice(0, 10) : '');
      setMilestoneId(d.milestoneId || '');
      setExternalDep(d.externalDependency || '');
      setExternalDepDate(
        d.externalDependencyDate ? d.externalDependencyDate.slice(0, 10) : ''
      );
      setNeedsRefinement(d.needsRefinement);
      setPinnedForToday(d.pinnedForToday);
      setSelectedTagIds(d.tags.map((tg) => tg.id));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (workItemId) {
      void loadDetail(workItemId);
    } else if (createDraft) {
      const defaultColId =
        columns.find((c) => c.category === 'open')?.id || columns[0]?.id || '';
      setDetail(null);
      setLoading(false);
      setErrorMsg(null);
      setTitle(createDraft.title);
      setDescription('');
      setAcceptanceCriteria('');
      setProjectId(createDraft.projectId || '');
      setColumnId(defaultColId);
      setSize('');
      setComplexity('');
      setRemainingMinutes('');
      setDueDate('');
      setMilestoneId(createDraft.milestoneId || '');
      setExternalDep('');
      setExternalDepDate('');
      setNeedsRefinement(!createDraft.projectId);
      setPinnedForToday(createDraft.pinnedForToday);
      setSelectedTagIds([]);
    } else {
      setDetail(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workItemId, createDraft]);

  if (!workItemId && !createDraft) return null;

  const isCreateMode = !workItemId && Boolean(createDraft);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim() || null,
        acceptanceCriteria: acceptanceCriteria.trim() || null,
        projectId: projectId || null,
        columnId: columnId || undefined,
        size: (size || null) as TaskSize | null,
        complexity: (complexity || null) as TaskComplexity | null,
        remainingMinutes: remainingMinutes.trim() ? Number.parseInt(remainingMinutes, 10) : null,
        dueDate: dueDate ? `${dueDate}T12:00:00.000Z` : null,
        milestoneId: milestoneId || null,
        externalDependency: externalDep.trim() || null,
        externalDependencyDate: externalDepDate ? `${externalDepDate}T12:00:00.000Z` : null,
        needsRefinement,
        pinnedForToday,
        tagIds: selectedTagIds,
      };
      const prevCol = detail ? columns.find((c) => c.id === detail.columnId) : undefined;
      const nextCol = columns.find((c) => c.id === columnId);
      const transitionedToDone = Boolean(
        workItemId && detail && nextCol?.category === 'done' && prevCol?.category !== 'done'
      );

      if (workItemId) {
        await api.updateWorkItem(workItemId, payload);
      } else {
        await api.createWorkItem(payload);
      }
      if (transitionedToDone) {
        onTaskCompleted?.({
          id: workItemId || undefined,
          title: payload.title,
          milestoneId: payload.milestoneId,
        });
      }
      onUpdated();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleAddRelation = async () => {
    if (!workItemId || !relTargetId) return;
    setErrorMsg(null);
    try {
      await api.addRelation(workItemId, relTargetId, relType);
      setRelTargetId('');
      await loadDetail(workItemId);
      onUpdated();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to add relation');
    }
  };

  const handleDeleteRelation = async (relationId: string) => {
    if (!workItemId) return;
    await api.deleteRelation(relationId);
    await loadDetail(workItemId);
    onUpdated();
  };

  const handleAddManualTime = async () => {
    if (!workItemId) return;
    const mins = Number.parseInt(manualMins, 10);
    if (!Number.isFinite(mins) || mins <= 0) return;
    await api.addManualTimeEntry(workItemId, {
      durationSeconds: mins * 60,
      note: manualNote.trim() || null,
    });
    setManualNote('');
    await loadDetail(workItemId);
    onUpdated();
  };

  const handleDeleteTimeEntry = async (entryId: string) => {
    if (!workItemId) return;
    await api.deleteTimeEntry(entryId);
    await loadDetail(workItemId);
    onUpdated();
  };

  const handleDeleteTask = async () => {
    if (!workItemId) return;
    await api.deleteWorkItem(workItemId);
    onUpdated();
    onClose();
  };

  const toggleTag = (tagId: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId]
    );
  };

  const relationLabel = (r: WorkItemDetail['relations'][number]) => {
    if (r.type === 'related_to') return t.task.relRelatedTo;
    if (r.type === 'blocks') {
      return r.direction === 'outgoing' ? t.task.relBlocks : t.task.relBlockedBy;
    }
    return r.direction === 'outgoing' ? t.task.relSubtaskOf : t.task.relParentOf;
  };

  const totalMins = detail ? Math.round(detail.totalLoggedSeconds / 60) : 0;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl dark:bg-slate-900 sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          {isCreateMode ? (
            <h2 className="text-lg font-bold">{t.task.createTitle}</h2>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!workItemId) return;
                  onClose();
                  onStartFocus(workItemId);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700"
              >
                <Play className="h-4 w-4" />
                <span>{t.today.startFocus}</span>
              </button>
              <span className="text-xs font-medium text-slate-500">
                {totalMins} {t.app.minutesShort} {t.sprint.logged.toLowerCase()}
              </span>
            </div>
          )}

          <div className="flex items-center gap-1">
            {!isCreateMode && (
              <button
                type="button"
                onClick={handleDeleteTask}
                aria-label={t.app.delete}
                className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t.app.close}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 pb-[calc(1.25rem+var(--safe-bottom))]">
          {loading && !detail ? (
            <p className="py-10 text-center text-sm text-slate-500">{t.app.loading}</p>
          ) : (
            <form id="task-detail-form" onSubmit={handleSave} className="space-y-4">
              {errorMsg && (
                <div className="rounded-xl bg-rose-50 p-3 text-sm font-medium text-rose-700 dark:bg-rose-950 dark:text-rose-200">
                  {errorMsg}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {t.task.title}
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 font-semibold outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.task.project}
                  </label>
                  <select
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="">{t.app.noProjectInbox}</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.task.column}
                  </label>
                  <select
                    value={columnId}
                    onChange={(e) => setColumnId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  >
                    {columns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.task.size}
                  </label>
                  <select
                    value={size}
                    onChange={(e) => setSize(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="">—</option>
                    {SIZES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.task.complexity}
                  </label>
                  <select
                    value={complexity}
                    onChange={(e) => setComplexity(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="">—</option>
                    {COMPLEXITIES.map((c) => (
                      <option key={c} value={c}>
                        {t.complexity[c]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.task.remainingMinutes}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={remainingMinutes}
                    onChange={(e) => setRemainingMinutes(e.target.value)}
                    placeholder={t.task.remainingHint}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.task.dueDate}
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              {milestones.length > 0 && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.task.milestone}
                  </label>
                  <select
                    value={milestoneId}
                    onChange={(e) => {
                      const nextMsId = e.target.value;
                      setMilestoneId(nextMsId);
                      if (nextMsId && !projectId) {
                        const chosen = milestones.find((m) => m.id === nextMsId);
                        if (chosen?.projectId) {
                          setProjectId(chosen.projectId);
                        }
                      }
                    }}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="">{t.app.none}</option>
                    <MilestoneOptions projects={projects} goals={goals} milestones={milestones} />
                  </select>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">
                  {t.task.description}
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">
                  {t.task.acceptanceCriteria}
                </label>
                <textarea
                  rows={2}
                  value={acceptanceCriteria}
                  onChange={(e) => setAcceptanceCriteria(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.task.externalDependency}
                  </label>
                  <input
                    type="text"
                    value={externalDep}
                    onChange={(e) => setExternalDep(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.task.externalDependencyDate}
                  </label>
                  <input
                    type="date"
                    value={externalDepDate}
                    onChange={(e) => setExternalDepDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              {tags.length > 0 && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.task.tags}
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {tags.map((tag) => {
                      const active = selectedTagIds.includes(tag.id);
                      return (
                        <button
                          key={tag.id}
                          type="button"
                          onClick={() => toggleTag(tag.id)}
                          className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                            active
                              ? 'bg-blue-600 text-white'
                              : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          #{tag.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-3 pt-1">
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={needsRefinement}
                    onChange={(e) => setNeedsRefinement(e.target.checked)}
                    className="h-4 w-4 rounded accent-blue-600"
                  />
                  <span>{t.task.needsRefinement}</span>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={pinnedForToday}
                    onChange={(e) => setPinnedForToday(e.target.checked)}
                    className="h-4 w-4 rounded accent-amber-500"
                  />
                  <span>{t.task.pinnedForToday}</span>
                </label>
              </div>

              {!isCreateMode && (
                <>
                  {/* Relationships Section */}
                  <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                    <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                      <Link2 className="h-4 w-4" />
                      {t.task.relations}
                    </h3>

                    {detail && detail.relations.length > 0 && (
                      <ul className="mb-3 space-y-1.5">
                        {detail.relations.map((r) => (
                          <li
                            key={r.id}
                            className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs dark:bg-slate-800"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-slate-600 dark:text-slate-300">
                                {relationLabel(r)}:
                              </span>{' '}
                              <span className="font-medium">{r.otherItemTitle}</span>{' '}
                              <span
                                className={`ml-1 rounded px-1.5 py-0.5 text-[11px] ${
                                  r.isResolved
                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                }`}
                              >
                                {r.otherItemColumnName}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteRelation(r.id)}
                              className="rounded p-1 text-slate-400 hover:text-rose-600"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <select
                        value={relType}
                        onChange={(e) => setRelType(e.target.value as RelationType)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="blocks">{t.task.relBlocks}</option>
                        <option value="subtask_of">{t.task.relSubtaskOf}</option>
                        <option value="related_to">{t.task.relRelatedTo}</option>
                      </select>
                      <select
                        value={relTargetId}
                        onChange={(e) => setRelTargetId(e.target.value)}
                        className="min-w-[160px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="">Task wählen…</option>
                        {allItems
                          .filter((i) => i.id !== workItemId)
                          .map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.title}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        onClick={handleAddRelation}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white dark:bg-slate-700"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{t.app.create}</span>
                      </button>
                    </div>
                  </div>

                  {/* Time Entries Section */}
                  <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                    <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                      <Clock className="h-4 w-4" />
                      {t.task.timeEntries}
                    </h3>

                    {detail && detail.timeEntries.length === 0 ? (
                      <p className="mb-2 text-xs text-slate-500">{t.task.noTimeLogged}</p>
                    ) : (
                      <ul className="mb-3 space-y-1.5">
                        {detail?.timeEntries.map((te) => (
                          <li
                            key={te.id}
                            className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs dark:bg-slate-800"
                          >
                            <div>
                              <span className="font-semibold">
                                {Math.round(te.durationSeconds / 60)} {t.app.minutesShort}
                              </span>
                              <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[11px] dark:bg-slate-700">
                                {te.source}
                              </span>
                              {te.sprintName && (
                                <span className="ml-1.5 text-slate-500">({te.sprintName})</span>
                              )}
                              {te.note && <span className="ml-1.5 text-slate-500">· {te.note}</span>}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteTimeEntry(te.id)}
                              className="rounded p-1 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <input
                        type="number"
                        min={1}
                        value={manualMins}
                        onChange={(e) => setManualMins(e.target.value)}
                        className="w-20 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                      />
                      <input
                        type="text"
                        value={manualNote}
                        onChange={(e) => setManualNote(e.target.value)}
                        placeholder={t.task.note}
                        className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                      />
                      <button
                        type="button"
                        onClick={handleAddManualTime}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                      >
                        + {t.task.addManualTime}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </form>
          )}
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
            type="submit"
            form="task-detail-form"
            disabled={saving}
            className="rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {isCreateMode ? t.app.create : t.app.save}
          </button>
        </div>
      </div>
    </div>
  );
}
