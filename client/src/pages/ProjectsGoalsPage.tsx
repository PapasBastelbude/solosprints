import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  Flag,
  FolderKanban,
  FolderPlus,
  Link2,
  Pencil,
  Plus,
  Search,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Goal,
  GoalWithMilestones,
  MilestoneWithProgress,
  Project,
  WorkItemEnriched,
} from '@solo-sprints/shared';
import { api } from '../api/client.js';
import { useI18n } from '../i18n/index.js';

interface Props {
  projects: Project[];
  goals: GoalWithMilestones[];
  milestones: MilestoneWithProgress[];
  workItems: WorkItemEnriched[];
  onRefresh: () => Promise<void>;
  onOpenDetail: (workItemId: string) => void;
}

export function ProjectsGoalsPage({
  projects,
  goals,
  milestones,
  workItems,
  onRefresh,
  onOpenDetail,
}: Props) {
  const { t } = useI18n();

  // Top-level Goal creation
  const [goalTitle, setGoalTitle] = useState('');

  // Project creation (optional parent Goal)
  const [projName, setProjName] = useState('');
  const [projColor, setProjColor] = useState('#2563eb');
  const [projGoalId, setProjGoalId] = useState('');

  // Inline Milestone inputs keyed by "project:<id>" or "goal:<id>"
  const [msInputs, setMsInputs] = useState<Record<string, string>>({});

  // Project edit modal state
  const [editProject, setEditProject] = useState<Project | null>(null);
  const [pName, setPName] = useState('');
  const [pDesc, setPDesc] = useState('');
  const [pColor, setPColor] = useState('#2563eb');
  const [pGoalId, setPGoalId] = useState('');

  // Goal edit modal state
  const [editGoal, setEditGoal] = useState<GoalWithMilestones | null>(null);
  const [gTitle, setGTitle] = useState('');
  const [gDesc, setGDesc] = useState('');
  const [gTargetDate, setGTargetDate] = useState('');
  const [gStatus, setGStatus] = useState<Goal['status']>('active');

  // Milestone edit & task assignment modal state (tracked by ID so refresh keeps modal live)
  const [editMsId, setEditMsId] = useState<string | null>(null);
  const [mTitle, setMTitle] = useState('');
  const [mDesc, setMDesc] = useState('');
  const [mTargetDate, setMTargetDate] = useState('');
  const [mOwner, setMOwner] = useState('');
  const [taskSearch, setTaskSearch] = useState('');

  const projectsById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const goalsById = useMemo(
    () => new Map(goals.map((g) => [g.id, g])),
    [goals]
  );

  const editMs = useMemo(
    () => (editMsId ? milestones.find((m) => m.id === editMsId) ?? null : null),
    [editMsId, milestones]
  );

  const standaloneProjects = useMemo(
    () => projects.filter((p) => !p.goalId),
    [projects]
  );

  const openProjectModal = (proj: Project) => {
    setEditProject(proj);
    setPName(proj.name);
    setPDesc(proj.description || '');
    setPColor(proj.color);
    setPGoalId(proj.goalId || '');
  };

  const openGoalModal = (goal: GoalWithMilestones) => {
    setEditGoal(goal);
    setGTitle(goal.title);
    setGDesc(goal.description || '');
    setGTargetDate(goal.targetDate ? goal.targetDate.slice(0, 10) : '');
    setGStatus(goal.status);
  };

  const openMilestoneModal = (ms: MilestoneWithProgress) => {
    setEditMsId(ms.id);
    setMTitle(ms.title);
    setMDesc(ms.description || '');
    setMTargetDate(ms.targetDate ? ms.targetDate.slice(0, 10) : '');
    setMOwner(ms.projectId ? `project:${ms.projectId}` : `goal:${ms.goalId || ''}`);
    setTaskSearch('');
  };

  const handleAddGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalTitle.trim()) return;
    await api.createGoal({ title: goalTitle.trim() });
    setGoalTitle('');
    await onRefresh();
  };

  const handleAddProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projName.trim()) return;
    await api.createProject({
      name: projName.trim(),
      color: projColor,
      goalId: projGoalId || null,
    });
    setProjName('');
    await onRefresh();
  };

  const handleAddMilestoneForKey = async (
    key: string,
    parent: { projectId?: string; goalId?: string }
  ) => {
    const title = msInputs[key]?.trim();
    if (!title) return;
    await api.createFlexibleMilestone({
      projectId: parent.projectId ?? null,
      goalId: parent.goalId ?? null,
      title,
    });
    setMsInputs((prev) => ({ ...prev, [key]: '' }));
    await onRefresh();
  };

  const handleSaveProject = async () => {
    if (!editProject || !pName.trim()) return;
    await api.updateProject(editProject.id, {
      name: pName.trim(),
      description: pDesc.trim() || null,
      color: pColor,
      goalId: pGoalId || null,
    });
    setEditProject(null);
    await onRefresh();
  };

  const handleSaveGoal = async () => {
    if (!editGoal || !gTitle.trim()) return;
    await api.updateGoal(editGoal.id, {
      title: gTitle.trim(),
      description: gDesc.trim() || null,
      targetDate: gTargetDate ? `${gTargetDate}T12:00:00.000Z` : null,
      status: gStatus,
    });
    setEditGoal(null);
    await onRefresh();
  };

  const handleSaveMilestone = async () => {
    if (!editMs || !mTitle.trim()) return;
    const ownerPatch: { projectId?: string | null; goalId?: string | null } = {};
    if (mOwner.startsWith('project:')) {
      ownerPatch.projectId = mOwner.slice('project:'.length);
      ownerPatch.goalId = null;
    } else if (mOwner.startsWith('goal:')) {
      ownerPatch.goalId = mOwner.slice('goal:'.length);
      ownerPatch.projectId = null;
    }

    await api.updateMilestone(editMs.id, {
      title: mTitle.trim(),
      description: mDesc.trim() || null,
      targetDate: mTargetDate ? `${mTargetDate}T12:00:00.000Z` : null,
      ...ownerPatch,
    });
    setEditMsId(null);
    await onRefresh();
  };

  const assignedTasks = useMemo(
    () => (editMs ? workItems.filter((w) => w.milestoneId === editMs.id) : []),
    [editMs, workItems]
  );

  const unassignedTasks = useMemo(() => {
    const q = taskSearch.trim().toLowerCase();
    return workItems.filter((w) => {
      if (w.milestoneId !== null) return false;
      if (q && !w.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [workItems, taskSearch]);

  const statusLabel = (status: Goal['status']) => {
    if (status === 'achieved') return t.projectsGoals.statusAchieved;
    if (status === 'archived') return t.projectsGoals.statusArchived;
    return t.projectsGoals.statusActive;
  };

  const renderMilestoneRow = (m: MilestoneWithProgress, accentColor?: string) => {
    const pct =
      m.totalTasks > 0 ? Math.round((m.completedTasks / m.totalTasks) * 100) : 0;
    return (
      <button
        key={m.id}
        type="button"
        onClick={() => openMilestoneModal(m)}
        className="tech-interactive group block w-full rounded-xl border border-slate-200/70 bg-slate-50/90 p-2.5 text-left text-sm transition hover:border-accent dark:border-slate-700/70 dark:bg-slate-800/80"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium transition-colors group-hover:text-accent">
            <Flag className="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-accent" />
            <span className="truncate">{m.title}</span>
          </span>
          <span className="font-mono-tech inline-flex shrink-0 items-center gap-1 text-xs text-slate-500">
            {m.completedTasks}/{m.totalTasks} ({pct}%)
            <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
          </span>
        </div>
        {m.description && (
          <p className="mt-0.5 truncate pl-5 text-xs text-slate-500">{m.description}</p>
        )}
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
          <div
            className="h-full rounded-full transition-all"
            style={{
              width: `${pct}%`,
              backgroundColor: accentColor || 'var(--ui-primary)',
            }}
          />
        </div>
      </button>
    );
  };

  const renderProjectCard = (p: Project, nestedUnderGoal: boolean) => {
    const projMilestones = milestones.filter((m) => m.projectId === p.id);
    const inputKey = `project:${p.id}`;
    const totalTasks = projMilestones.reduce((acc, m) => acc + m.totalTasks, 0);
    const completedTasks = projMilestones.reduce((acc, m) => acc + m.completedTasks, 0);

    return (
      <div
        key={p.id}
        className={`rounded-xl p-3.5 transition hover:border-accent ${
          nestedUnderGoal
            ? 'border border-slate-200/90 bg-white/75 dark:border-slate-700/80 dark:bg-slate-900/65'
            : 'tech-card'
        }`}
        style={{ borderLeftWidth: '4px', borderLeftColor: p.color }}
      >
        <div className="flex items-start justify-between gap-2">
          <button
            type="button"
            onClick={() => openProjectModal(p)}
            className="group flex min-w-0 flex-1 items-start gap-2.5 text-left"
          >
            <FolderKanban
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{ color: p.color }}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="inline-flex items-center gap-1.5 truncate font-semibold transition-colors group-hover:text-accent">
                  <span className="truncate">{p.name}</span>
                  <Pencil className="h-3.5 w-3.5 shrink-0 text-accent opacity-0 transition-opacity group-hover:opacity-100" />
                </p>
                {projMilestones.length > 0 && (
                  <span className="font-mono-tech rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {completedTasks}/{totalTasks}
                  </span>
                )}
              </div>
              {p.description && (
                <p className="mt-0.5 truncate text-xs text-slate-500">{p.description}</p>
              )}
            </div>
          </button>

          <button
            type="button"
            aria-label={`${t.app.delete}: ${p.name}`}
            onClick={async () => {
              await api.deleteProject(p.id);
              await onRefresh();
            }}
            className="rounded-lg p-1.5 text-slate-400 hover:text-rose-600"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>

        {/* Project Milestones */}
        <div className="mt-3 space-y-2">
          {projMilestones.length > 0 && (
            <div className="space-y-1.5">
              {projMilestones.map((m) => renderMilestoneRow(m, p.color))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAddMilestoneForKey(inputKey, { projectId: p.id });
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={msInputs[inputKey] || ''}
              onChange={(e) =>
                setMsInputs((prev) => ({ ...prev, [inputKey]: e.target.value }))
              }
              placeholder={t.projectsGoals.newProjectMilestone}
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <button
              type="submit"
              className="btn-accent inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t.app.create}</span>
            </button>
          </form>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{t.projectsGoals.title}</h1>
      </header>

      {/* Top Quick-Create Strip: Goals above Projects */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="tech-card space-y-2.5 rounded-2xl p-4">
          <h2 className="font-mono-tech flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
            <Target className="h-3.5 w-3.5 text-accent" />
            <span>{t.projectsGoals.newGoal}</span>
          </h2>
          <form onSubmit={handleAddGoal} className="flex flex-wrap gap-2">
            <input
              type="text"
              required
              value={goalTitle}
              onChange={(e) => setGoalTitle(e.target.value)}
              placeholder={t.projectsGoals.newGoal}
              className="min-w-[180px] flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
            <button
              type="submit"
              className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold"
            >
              <Target className="h-4 w-4" />
              <span>{t.app.create}</span>
            </button>
          </form>
        </section>

        <section className="tech-card space-y-2.5 rounded-2xl p-4">
          <h2 className="font-mono-tech flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
            <FolderPlus className="h-3.5 w-3.5 text-accent" />
            <span>{t.projectsGoals.newProject}</span>
          </h2>
          <form onSubmit={handleAddProject} className="flex flex-wrap gap-2">
            <input
              type="text"
              required
              value={projName}
              onChange={(e) => setProjName(e.target.value)}
              placeholder={t.projectsGoals.newProject}
              className="min-w-[150px] flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
            <input
              type="color"
              aria-label={t.projectsGoals.color}
              value={projColor}
              onChange={(e) => setProjColor(e.target.value)}
              className="h-9 w-11 rounded-xl border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900"
            />
            <select
              aria-label={t.projectsGoals.parentGoal}
              value={projGoalId}
              onChange={(e) => setProjGoalId(e.target.value)}
              className="max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="">{t.projectsGoals.noParentGoal}</option>
              {goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {t.projectsGoals.goalPrefix}: {g.title}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold"
            >
              <FolderPlus className="h-4 w-4" />
              <span>{t.app.create}</span>
            </button>
          </form>
        </section>
      </div>

      {/* Section 1: Goals -> Linked Projects -> Project Milestones + Direct Goal Milestones */}
      <section className="space-y-3">
        <h2 className="font-mono-tech text-xs font-bold uppercase tracking-wider text-slate-500">
          {t.projectsGoals.goals} ({goals.length})
        </h2>

        {goals.length === 0 ? (
          <div className="tech-card rounded-2xl border-dashed p-5 text-sm text-slate-500">
            {t.projectsGoals.emptyGoals}
          </div>
        ) : (
          <div className="space-y-4">
            {goals.map((g) => {
              const goalProjects = projects.filter((p) => p.goalId === g.id);
              const goalProjectIds = new Set(goalProjects.map((p) => p.id));
              const directMilestones = milestones.filter(
                (m) => m.goalId === g.id && !m.projectId
              );
              const nestedProjectMilestones = milestones.filter(
                (m) => m.projectId && goalProjectIds.has(m.projectId)
              );
              const allGoalMilestones = [...directMilestones, ...nestedProjectMilestones];
              const totalGoalTasks = allGoalMilestones.reduce(
                (acc, m) => acc + m.totalTasks,
                0
              );
              const completedGoalTasks = allGoalMilestones.reduce(
                (acc, m) => acc + m.completedTasks,
                0
              );
              const goalPct =
                totalGoalTasks > 0
                  ? Math.round((completedGoalTasks / totalGoalTasks) * 100)
                  : 0;
              const goalInputKey = `goal:${g.id}`;

              return (
                <div key={g.id} className="tech-card space-y-4 rounded-2xl p-4 sm:p-5">
                  {/* Goal Header */}
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openGoalModal(g)}
                      className="group min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Target className="h-4 w-4 shrink-0 text-accent" />
                        <h3 className="inline-flex items-center gap-1.5 text-lg font-bold transition-colors group-hover:text-accent">
                          <span>{g.title}</span>
                          <Pencil className="h-3.5 w-3.5 text-accent opacity-0 transition-opacity group-hover:opacity-100" />
                        </h3>
                        {g.status !== 'active' && (
                          <span className="badge-detail rounded px-1.5 py-0.5 text-[10px] font-bold uppercase">
                            {statusLabel(g.status)}
                          </span>
                        )}
                        {g.targetDate && (
                          <span className="font-mono-tech rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {g.targetDate.slice(0, 10)}
                          </span>
                        )}
                        {totalGoalTasks > 0 && (
                          <span className="font-mono-tech rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            {completedGoalTasks}/{totalGoalTasks} ({goalPct}%)
                          </span>
                        )}
                      </div>
                      {g.description && (
                        <p className="mt-1 pl-6 text-xs text-slate-500">{g.description}</p>
                      )}
                      {totalGoalTasks > 0 && (
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${goalPct}%`,
                              backgroundColor: 'var(--ui-primary)',
                            }}
                          />
                        </div>
                      )}
                    </button>

                    <button
                      type="button"
                      aria-label={`${t.app.delete}: ${g.title}`}
                      onClick={async () => {
                        await api.deleteGoal(g.id);
                        await onRefresh();
                      }}
                      className="rounded p-1.5 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Nested Projects inside this Goal */}
                  {goalProjects.length > 0 && (
                    <div className="space-y-2.5 border-l-2 border-slate-200 pl-3 sm:pl-4 dark:border-slate-700/80">
                      <p className="font-mono-tech text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        {t.projectsGoals.assignedProjects} ({goalProjects.length})
                      </p>
                      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                        {goalProjects.map((p) => renderProjectCard(p, true))}
                      </div>
                    </div>
                  )}

                  {/* Direct Goal Milestones */}
                  <div className="space-y-2 border-t border-slate-200/70 pt-3 dark:border-slate-800">
                    <p className="font-mono-tech text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      {t.projectsGoals.directMilestones} ({directMilestones.length})
                    </p>

                    {directMilestones.length > 0 && (
                      <div className="space-y-1.5">
                        {directMilestones.map((m) => renderMilestoneRow(m))}
                      </div>
                    )}

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleAddMilestoneForKey(goalInputKey, { goalId: g.id });
                      }}
                      className="flex gap-2"
                    >
                      <input
                        type="text"
                        value={msInputs[goalInputKey] || ''}
                        onChange={(e) =>
                          setMsInputs((prev) => ({
                            ...prev,
                            [goalInputKey]: e.target.value,
                          }))
                        }
                        placeholder={t.projectsGoals.newGoalMilestone}
                        className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                      />
                      <button
                        type="submit"
                        className="btn-accent inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{t.app.create}</span>
                      </button>
                    </form>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Standalone Projects (no Goal assigned) */}
      <section className="space-y-3">
        <h2 className="font-mono-tech text-xs font-bold uppercase tracking-wider text-slate-500">
          {t.projectsGoals.standaloneProjects} ({standaloneProjects.length})
        </h2>

        {standaloneProjects.length === 0 ? (
          <div className="tech-card rounded-2xl border-dashed p-4 text-xs text-slate-500">
            {t.projectsGoals.emptyStandaloneProjects}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {standaloneProjects.map((p) => renderProjectCard(p, false))}
          </div>
        )}
      </section>

      {/* Edit Project Modal (with optional Parent Goal selection) */}
      {editProject && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center sm:p-4"
          onClick={() => setEditProject(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="tech-card w-full max-w-md space-y-4 rounded-t-2xl p-5 sm:rounded-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">{t.projectsGoals.editProject}</h2>
              <button
                type="button"
                onClick={() => setEditProject(null)}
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
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">
                  {t.projectsGoals.parentGoal}
                </label>
                <select
                  value={pGoalId}
                  onChange={(e) => setPGoalId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">{t.projectsGoals.noParentGoal}</option>
                  {goals.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">
                  {t.projectsGoals.description}
                </label>
                <textarea
                  rows={2}
                  value={pDesc}
                  onChange={(e) => setPDesc(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div className="flex items-center gap-3">
                <label className="text-xs font-semibold text-slate-500">
                  {t.projectsGoals.color}
                </label>
                <input
                  type="color"
                  value={pColor}
                  onChange={(e) => setPColor(e.target.value)}
                  className="h-9 w-14 rounded-lg border border-slate-200 bg-transparent p-0.5 dark:border-slate-700"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditProject(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm dark:border-slate-700"
              >
                {t.app.cancel}
              </button>
              <button
                type="button"
                onClick={handleSaveProject}
                className="btn-accent rounded-xl px-5 py-2 text-sm font-semibold"
              >
                {t.app.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Goal Modal (Top-Level) */}
      {editGoal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center sm:p-4"
          onClick={() => setEditGoal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="tech-card w-full max-w-md space-y-4 rounded-t-2xl p-5 sm:rounded-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">{t.projectsGoals.editGoal}</h2>
              <button
                type="button"
                onClick={() => setEditGoal(null)}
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
                  value={gTitle}
                  onChange={(e) => setGTitle(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">
                  {t.projectsGoals.description}
                </label>
                <textarea
                  rows={2}
                  value={gDesc}
                  onChange={(e) => setGDesc(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.projectsGoals.status}
                  </label>
                  <select
                    value={gStatus}
                    onChange={(e) => setGStatus(e.target.value as Goal['status'])}
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="active">{t.projectsGoals.statusActive}</option>
                    <option value="achieved">{t.projectsGoals.statusAchieved}</option>
                    <option value="archived">{t.projectsGoals.statusArchived}</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.projectsGoals.targetDate}
                  </label>
                  <input
                    type="date"
                    value={gTargetDate}
                    onChange={(e) => setGTargetDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditGoal(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm dark:border-slate-700"
              >
                {t.app.cancel}
              </button>
              <button
                type="button"
                onClick={handleSaveGoal}
                className="btn-accent rounded-xl px-5 py-2 text-sm font-semibold"
              >
                {t.app.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Milestone + Flexible Parent Switch + 1-Click Unassigned Tasks Assignment Modal */}
      {editMs && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center sm:p-4"
          onClick={() => setEditMsId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="tech-card flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <h2 className="text-lg font-bold">{t.projectsGoals.editMilestone}</h2>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={t.app.delete}
                  onClick={async () => {
                    await api.deleteMilestone(editMs.id);
                    setEditMsId(null);
                    await onRefresh();
                  }}
                  className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setEditMsId(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.task.title}
                  </label>
                  <input
                    type="text"
                    value={mTitle}
                    onChange={(e) => setMTitle(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.projectsGoals.milestoneOwner}
                  </label>
                  <select
                    value={mOwner}
                    onChange={(e) => setMOwner(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  >
                    {projects.length > 0 && (
                      <optgroup label={t.projectsGoals.projects}>
                        {projects.map((p) => {
                          const parentGoal = p.goalId ? goalsById.get(p.goalId) : undefined;
                          return (
                            <option key={`project:${p.id}`} value={`project:${p.id}`}>
                              {p.name}
                              {parentGoal ? ` (${parentGoal.title})` : ''}
                            </option>
                          );
                        })}
                      </optgroup>
                    )}
                    {goals.length > 0 && (
                      <optgroup label={t.projectsGoals.goalsDirectGroup}>
                        {goals.map((g) => (
                          <option key={`goal:${g.id}`} value={`goal:${g.id}`}>
                            {g.title}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.projectsGoals.description}
                  </label>
                  <textarea
                    rows={2}
                    value={mDesc}
                    onChange={(e) => setMDesc(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    {t.projectsGoals.targetDate}
                  </label>
                  <input
                    type="date"
                    value={mTargetDate}
                    onChange={(e) => setMTargetDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              {/* Currently Assigned Tasks */}
              <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                  {t.projectsGoals.assignedTasks} ({assignedTasks.length})
                </h3>
                <div className="space-y-1.5">
                  {assignedTasks.map((task) => {
                    const proj = task.projectId ? projectsById.get(task.projectId) : undefined;
                    return (
                      <div
                        key={task.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenDetail(task.id)}
                          className="group flex min-w-0 flex-1 items-center gap-1.5 text-left"
                        >
                          {proj && (
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: proj.color }}
                            />
                          )}
                          <span className="truncate font-medium transition-colors group-hover:text-accent">
                            {task.title}
                          </span>
                          <Pencil className="h-3 w-3 shrink-0 text-accent opacity-0 transition-opacity group-hover:opacity-100" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.updateWorkItem(task.id, { milestoneId: null });
                            await onRefresh();
                          }}
                          className="shrink-0 rounded-lg border border-slate-200 px-2 py-1 text-[11px] hover:bg-white dark:border-slate-700"
                        >
                          {t.projectsGoals.unassign}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Unassigned Tasks -> 1-Click Assign */}
              <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-accent">
                    <Link2 className="h-3.5 w-3.5" />
                    <span>
                      {t.projectsGoals.unassignedTasks} ({unassignedTasks.length})
                    </span>
                  </h3>
                </div>

                <div className="relative mb-2">
                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={taskSearch}
                    onChange={(e) => setTaskSearch(e.target.value)}
                    placeholder={t.projectsGoals.searchTasks}
                    className="w-full rounded-xl border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>

                <div className="max-h-56 space-y-1.5 overflow-y-auto">
                  {unassignedTasks.map((task) => {
                    const proj = task.projectId ? projectsById.get(task.projectId) : undefined;
                    return (
                      <div
                        key={task.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenDetail(task.id)}
                          className="group min-w-0 flex-1 text-left"
                        >
                          <p className="flex items-center gap-1.5 truncate font-semibold transition-colors group-hover:text-accent">
                            <span className="truncate">{task.title}</span>
                            <Pencil className="h-3 w-3 shrink-0 text-accent opacity-0 transition-opacity group-hover:opacity-100" />
                          </p>
                          {proj && (
                            <span className="text-[11px] text-slate-500">{proj.name}</span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.updateWorkItem(task.id, {
                              milestoneId: editMs.id,
                              ...(editMs.projectId && !task.projectId
                                ? { projectId: editMs.projectId }
                                : {}),
                            });
                            await onRefresh();
                          }}
                          className="btn-accent inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold"
                        >
                          <Plus className="h-3 w-3" />
                          <span>{t.projectsGoals.assignToMilestone}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditMsId(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm dark:border-slate-700"
              >
                {t.app.cancel}
              </button>
              <button
                type="button"
                onClick={handleSaveMilestone}
                className="btn-accent rounded-xl px-5 py-2 text-sm font-semibold"
              >
                {t.app.save}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
