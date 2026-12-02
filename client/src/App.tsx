import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  FocusSessionDetail,
  GoalWithMilestones,
  MilestoneWithProgress,
  Project,
  RitualOccurrence,
  RitualTemplate,
  Sidequest,
  Sprint,
  SprintTemplate,
  SprintWithDetails,
  Tag,
  WorkflowColumn,
  WorkItemEnriched,
  WorkspaceSettings,
} from '@solo-sprints/shared';
import { api, ApiError } from './api/client.js';
import {
  CelebrationOverlay,
  loadCelebrationStyle,
  saveCelebrationStyle,
  type CelebrationEvent,
  type CelebrationStyle,
} from './components/CelebrationOverlay.js';
import { FocusOverlay } from './components/FocusOverlay.js';
import { Layout, type NavTab } from './components/Layout.js';
import { QuickCaptureModal, type QuickCaptureDraft } from './components/QuickCaptureModal.js';
import { RitualRunnerModal } from './components/RitualRunnerModal.js';
import { SprintCompleteWizard } from './components/SprintCompleteWizard.js';
import { TaskDetailSheet } from './components/TaskDetailSheet.js';
import { useAccentTheme } from './hooks/useAccentTheme.js';
import { useTextScale } from './hooks/useTextScale.js';
import { useTheme } from './hooks/useTheme.js';
import { I18nProvider, useI18n } from './i18n/index.js';
import { BacklogPage } from './pages/BacklogPage.js';
import { HistoryPage } from './pages/HistoryPage.js';
import { ProjectsGoalsPage } from './pages/ProjectsGoalsPage.js';
import { RitualsPage } from './pages/RitualsPage.js';
import { SettingsPage } from './pages/SettingsPage.js';
import { SidequestsPage } from './pages/SidequestsPage.js';
import { SprintPage } from './pages/SprintPage.js';
import { TodayPage } from './pages/TodayPage.js';

function getInitialTab(): NavTab {
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab');
  const valid: NavTab[] = [
    'today',
    'sprint',
    'backlog',
    'rituals',
    'sidequests',
    'projects',
    'history',
    'settings',
  ];
  return valid.includes(tab as NavTab) ? (tab as NavTab) : 'today';
}

export function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(true);
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);

  const [settings, setSettings] = useState<WorkspaceSettings | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [columns, setColumns] = useState<WorkflowColumn[]>([]);
  const [goals, setGoals] = useState<GoalWithMilestones[]>([]);
  const [milestones, setMilestones] = useState<MilestoneWithProgress[]>([]);
  const [workItems, setWorkItems] = useState<WorkItemEnriched[]>([]);
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [sprintTemplates, setSprintTemplates] = useState<SprintTemplate[]>([]);
  const [selectedSprintId, setSelectedSprintId] = useState<string | null>(null);
  const [selectedSprint, setSelectedSprint] = useState<SprintWithDetails | null>(null);

  const [activeFocus, setActiveFocus] = useState<FocusSessionDetail | null>(null);
  const [focusOverlayOpen, setFocusOverlayOpen] = useState(false);
  const [switchConflict, setSwitchConflict] = useState<{
    targetWorkItemId: string;
    activeTitle: string;
  } | null>(null);

  const [ritualTemplates, setRitualTemplates] = useState<RitualTemplate[]>([]);
  const [ritualOccurrences, setRitualOccurrences] = useState<RitualOccurrence[]>([]);
  const [activeRitualOcc, setActiveRitualOcc] = useState<RitualOccurrence | null>(null);
  const [sidequests, setSidequests] = useState<Sidequest[]>([]);

  const [activeTab, setActiveTab] = useState<NavTab>(getInitialTab);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(
    () => new URLSearchParams(window.location.search).get('capture') === '1'
  );
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);
  const [createTaskDraft, setCreateTaskDraft] = useState<QuickCaptureDraft | null>(null);
  const [completeSprintId, setCompleteSprintId] = useState<string | null>(null);
  const [celebration, setCelebration] = useState<CelebrationEvent | null>(null);
  const [celebrationStyle, setCelebrationStyle] =
    useState<CelebrationStyle>(loadCelebrationStyle);

  const handleChangeCelebrationStyle = useCallback((next: CelebrationStyle) => {
    setCelebrationStyle(next);
    saveCelebrationStyle(next);
    if (next === 'off') {
      setCelebration(null);
    }
  }, []);

  const handlePreviewCelebration = useCallback(() => {
    if (celebrationStyle === 'off') return;
    setCelebration({
      id: Date.now() + Math.random(),
      kind: 'task',
      title: '',
      isPreview: true,
      sprintCompleted: 4,
      sprintTotal: 5,
    });
  }, [celebrationStyle]);

  const openTaskDetail = useCallback((id: string) => {
    setCreateTaskDraft(null);
    setDetailTaskId(id);
  }, []);

  useTheme(settings?.theme || 'system');
  useTextScale(settings?.textScale || 'normal');
  useAccentTheme(
    settings?.uiPrimaryColor || '#2563eb',
    settings?.uiDetailColor || '#06b6d4',
    settings?.uiSurfaceColor || '#0b1120'
  );

  const refreshAll = useCallback(async () => {
    const [
      s,
      p,
      tg,
      c,
      g,
      ms,
      wi,
      sp,
      stpl,
      af,
      rtpl,
      rocc,
      sq,
    ] = await Promise.all([
      api.getSettings(),
      api.getProjects(),
      api.getTags(),
      api.getColumns(),
      api.getGoals(),
      api.getMilestones(),
      api.getWorkItems({ includeDone: true }),
      api.getSprints(),
      api.getSprintTemplates(),
      api.getActiveFocus(),
      api.getRitualTemplates(),
      api.getRitualOccurrences(),
      api.getSidequests(),
    ]);
    setSettings(s);
    setProjects(p);
    setTags(tg);
    setColumns(c);
    setGoals(g);
    setMilestones(ms);
    setWorkItems(wi);
    setSprints(sp);
    setSprintTemplates(stpl);
    setActiveFocus(af);
    setRitualTemplates(rtpl);
    setRitualOccurrences(rocc);
    setSidequests(sq);

    setSelectedSprintId((prev) => {
      const stillOpen = sp.find((x) => x.id === prev && x.status !== 'completed');
      if (stillOpen) return stillOpen.id;
      const active = sp.find((x) => x.status === 'active');
      if (active) return active.id;
      const planned = sp.find((x) => x.status === 'planned');
      return planned?.id || null;
    });
  }, []);

  useEffect(() => {
    api
      .authStatus()
      .then((status) => {
        setAuthenticated(status.authenticated);
        setAuthChecked(true);
        if (status.authenticated) {
          void refreshAll();
        }
      })
      .catch(() => setAuthChecked(true));
  }, [refreshAll]);

  useEffect(() => {
    if (!authenticated) return;
    if (!selectedSprintId) {
      setSelectedSprint(null);
      return;
    }
    api.getSprint(selectedSprintId).then(setSelectedSprint).catch(() => setSelectedSprint(null));
  }, [authenticated, selectedSprintId, sprints, workItems, columns]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    try {
      await api.login(loginPassword);
      setAuthenticated(true);
      await refreshAll();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login failed');
    }
  };

  const handleStartFocus = async (
    workItemId: string,
    switchAction?: 'finish_previous' | 'discard_previous'
  ) => {
    try {
      const session = await api.startFocus({ workItemId, switchAction });
      setActiveFocus(session);
      setSwitchConflict(null);
      setFocusOverlayOpen(true);
      await refreshAll();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ACTIVE_SESSION_EXISTS') {
        const details = err.details as { activeSession?: FocusSessionDetail } | undefined;
        setSwitchConflict({
          targetWorkItemId: workItemId,
          activeTitle: details?.activeSession?.workItemTitle || 'Task',
        });
      }
    }
  };

  const projectsById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const activeSprintSummary = sprints.find((s) => s.status === 'active') || null;
  const activeSprintDetails =
    activeSprintSummary && selectedSprint?.id === activeSprintSummary.id
      ? selectedSprint
      : null;

  const [fetchedActiveSprint, setFetchedActiveSprint] = useState<SprintWithDetails | null>(null);
  useEffect(() => {
    if (!authenticated || !activeSprintSummary) {
      setFetchedActiveSprint(null);
      return;
    }
    if (activeSprintDetails) {
      setFetchedActiveSprint(activeSprintDetails);
    } else {
      api.getSprint(activeSprintSummary.id).then(setFetchedActiveSprint).catch(() => undefined);
    }
  }, [authenticated, activeSprintSummary?.id, activeSprintDetails, workItems]);

  const overdueSprintName =
    activeSprintSummary && Date.parse(activeSprintSummary.endDate) <= Date.now()
      ? activeSprintSummary.name
      : null;

  const doneColumn = useMemo(
    () => columns.find((c) => c.category === 'done') || null,
    [columns]
  );

  const celebrateTaskCompletion = useCallback(
    (info: { id?: string; title: string; milestoneId: string | null }) => {
      if (celebrationStyle === 'off') return;

      let milestoneName: string | undefined;
      let milestoneCompleted: number | undefined;
      let milestoneTotal: number | undefined;

      if (info.milestoneId) {
        const ms = milestones.find((m) => m.id === info.milestoneId);
        if (ms) {
          milestoneName = ms.title;
          milestoneTotal = ms.totalTasks;
          milestoneCompleted = Math.min(ms.totalTasks, ms.completedTasks + 1);
        }
      }

      let sprintCompleted: number | undefined;
      let sprintTotal: number | undefined;
      if (
        fetchedActiveSprint &&
        info.id &&
        fetchedActiveSprint.items.some((i) => i.id === info.id)
      ) {
        const catMap = new Map(columns.map((c) => [c.id, c.category]));
        const doneBefore = fetchedActiveSprint.items.filter(
          (i) => catMap.get(i.columnId) === 'done'
        ).length;
        sprintTotal = fetchedActiveSprint.items.length;
        sprintCompleted = Math.min(sprintTotal, doneBefore + 1);
      }

      setCelebration({
        id: Date.now() + Math.random(),
        kind: 'task',
        title: info.title,
        milestoneName,
        milestoneCompleted,
        milestoneTotal,
        sprintCompleted,
        sprintTotal,
      });
    },
    [celebrationStyle, milestones, fetchedActiveSprint, columns]
  );

  const handleMoveTask = useCallback(
    async (workItemId: string, targetColumnId: string) => {
      const item =
        workItems.find((w) => w.id === workItemId) ||
        fetchedActiveSprint?.items.find((w) => w.id === workItemId);
      const prevCat = item ? columns.find((c) => c.id === item.columnId)?.category : undefined;
      const nextCat = columns.find((c) => c.id === targetColumnId)?.category;
      const transitionedToDone = Boolean(nextCat === 'done' && prevCat !== 'done');

      await api.moveWorkItem(workItemId, targetColumnId);
      if (transitionedToDone && item) {
        celebrateTaskCompletion({
          id: item.id,
          title: item.title,
          milestoneId: item.milestoneId,
        });
      }
      await refreshAll();
    },
    [workItems, fetchedActiveSprint, columns, celebrateTaskCompletion, refreshAll]
  );

  const handleCompleteTask = useCallback(
    async (workItemId: string) => {
      if (!doneColumn) return;
      await handleMoveTask(workItemId, doneColumn.id);
    },
    [doneColumn, handleMoveTask]
  );

  const handleToggleSidequest = useCallback(
    async (id: string) => {
      const wasOpen = sidequests.find((s) => s.id === id)?.status === 'open';
      const res = await api.toggleSidequest(id);
      if (wasOpen && res.sidequest.status === 'done' && celebrationStyle !== 'off') {
        setCelebration({
          id: Date.now() + Math.random(),
          kind: 'sidequest',
          title: res.sidequest.title,
        });
      }
      await refreshAll();
    },
    [sidequests, celebrationStyle, refreshAll]
  );

  if (!authChecked) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center text-sm text-slate-500">
        Solo Sprints…
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center p-4">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
        >
          <h1 className="text-xl font-bold">Solo Sprints</h1>
          {loginError && <p className="text-sm text-rose-600">{loginError}</p>}
          <input
            type="password"
            required
            value={loginPassword}
            onChange={(e) => setLoginPassword(e.target.value)}
            placeholder="App-Passwort"
            className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
          />
          <button
            type="submit"
            className="w-full rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white"
          >
            Anmelden
          </button>
        </form>
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center text-sm text-slate-500">
        Lade Workspace…
      </div>
    );
  }

  return (
    <I18nProvider lang={settings.language}>
      <Layout
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        onOpenQuickCapture={() => setQuickCaptureOpen(true)}
        activeFocus={activeFocus}
        onOpenFocusOverlay={() => setFocusOverlayOpen(true)}
        overdueSprintName={overdueSprintName}
        onOpenSprintComplete={() => {
          if (activeSprintSummary) setCompleteSprintId(activeSprintSummary.id);
        }}
      >
        {activeTab === 'today' && (
          <TodayPage
            activeFocus={activeFocus}
            activeSprint={fetchedActiveSprint}
            columns={columns}
            projectsById={projectsById}
            ritualOccurrences={ritualOccurrences}
            sidequests={sidequests}
            onOpenFocusOverlay={() => setFocusOverlayOpen(true)}
            onStartFocus={(id) => void handleStartFocus(id)}
            onOpenDetail={openTaskDetail}
            onStartRitual={setActiveRitualOcc}
            onToggleSidequest={(id) => void handleToggleSidequest(id)}
            onCompleteTask={doneColumn ? (id) => void handleCompleteTask(id) : undefined}
            onGoToSprint={() => setActiveTab('sprint')}
          />
        )}

        {activeTab === 'sprint' && (
          <SprintPage
            sprints={sprints}
            selectedSprint={selectedSprint}
            selectedSprintId={selectedSprintId}
            onSelectSprintId={setSelectedSprintId}
            columns={columns}
            projects={projects}
            templates={sprintTemplates}
            hasGeminiApiKey={settings.hasGeminiApiKey}
            onRefresh={refreshAll}
            onOpenDetail={openTaskDetail}
            onStartFocus={(id) => void handleStartFocus(id)}
            onMoveTask={handleMoveTask}
            onOpenCompleteWizard={setCompleteSprintId}
          />
        )}

        {activeTab === 'backlog' && (
          <BacklogPage
            items={workItems}
            projects={projects}
            columns={columns}
            goals={goals}
            milestones={milestones}
            tags={tags}
            activeSprint={activeSprintSummary}
            onRefresh={refreshAll}
            onOpenDetail={openTaskDetail}
          />
        )}

        {activeTab === 'rituals' && (
          <RitualsPage
            templates={ritualTemplates}
            occurrences={ritualOccurrences}
            hasGoogleConnected={Boolean(settings.googleConnectedEmail)}
            onRefresh={refreshAll}
            onStartRitualRunner={setActiveRitualOcc}
          />
        )}

        {activeTab === 'sidequests' && (
          <SidequestsPage
            sidequests={sidequests}
            hasGoogleConnected={Boolean(settings.googleConnectedEmail)}
            onRefresh={refreshAll}
            onToggleSidequest={handleToggleSidequest}
          />
        )}

        {activeTab === 'projects' && (
          <ProjectsGoalsPage
            projects={projects}
            goals={goals}
            milestones={milestones}
            workItems={workItems}
            onRefresh={refreshAll}
            onOpenDetail={openTaskDetail}
          />
        )}

        {activeTab === 'history' && <HistoryPage sprints={sprints} onRefresh={refreshAll} />}

        {activeTab === 'settings' && (
          <SettingsPage
            settings={settings}
            templates={sprintTemplates}
            celebrationStyle={celebrationStyle}
            onChangeCelebrationStyle={handleChangeCelebrationStyle}
            onPreviewCelebration={handlePreviewCelebration}
            onRefresh={refreshAll}
          />
        )}
      </Layout>

      <QuickCaptureModal
        open={quickCaptureOpen}
        projects={projects}
        goals={goals}
        milestones={milestones}
        onClose={() => setQuickCaptureOpen(false)}
        onCaptured={() => void refreshAll()}
        onExpandToFullDialog={(draft) => {
          setQuickCaptureOpen(false);
          setDetailTaskId(null);
          setCreateTaskDraft(draft);
        }}
      />

      <TaskDetailSheet
        workItemId={detailTaskId}
        createDraft={createTaskDraft}
        projects={projects}
        columns={columns}
        tags={tags}
        goals={goals}
        milestones={milestones}
        allItems={workItems}
        onClose={() => {
          setDetailTaskId(null);
          setCreateTaskDraft(null);
        }}
        onUpdated={() => void refreshAll()}
        onTaskCompleted={(info) => celebrateTaskCompletion(info)}
        onStartFocus={(id) => void handleStartFocus(id)}
      />

      <SprintCompleteWizard
        sprintId={completeSprintId}
        onClose={() => setCompleteSprintId(null)}
        onCompleted={() => void refreshAll()}
      />

      <RitualRunnerModal
        occurrence={activeRitualOcc}
        refinementItems={workItems.filter((w) => w.needsRefinement)}
        sprintItems={fetchedActiveSprint?.items || []}
        activeSprint={fetchedActiveSprint}
        projects={projects}
        hasGeminiKey={settings.hasGeminiApiKey}
        onClose={() => setActiveRitualOcc(null)}
        onCompleted={() => void refreshAll()}
        onRitualFinished={(occ) => {
          if (celebrationStyle === 'off') return;
          setCelebration({
            id: Date.now() + Math.random(),
            kind: 'ritual',
            title: occ.title,
          });
        }}
        onStartFocus={(id) => void handleStartFocus(id)}
      />

      <FocusOverlay
        session={activeFocus}
        open={focusOverlayOpen}
        bgColor={settings.focusBgColor}
        onChangeBgColor={async (hex) => {
          const updated = await api.updateSettings({ focusBgColor: hex });
          setSettings(updated);
        }}
        onCloseView={() => setFocusOverlayOpen(false)}
        onPause={async () => {
          if (!activeFocus) return;
          const s = await api.pauseFocus(activeFocus.id);
          setActiveFocus(s);
        }}
        onResume={async () => {
          if (!activeFocus) return;
          const s = await api.resumeFocus(activeFocus.id);
          setActiveFocus(s);
        }}
        onFinish={async () => {
          if (!activeFocus) return;
          await api.finishFocus(activeFocus.id, `ui-fin-${activeFocus.id}`);
          setFocusOverlayOpen(false);
          await refreshAll();
        }}
        onDiscard={async () => {
          if (!activeFocus) return;
          await api.discardFocus(activeFocus.id);
          setFocusOverlayOpen(false);
          await refreshAll();
        }}
      />

      {/* Explicit Focus Task-Switch Dialog */}
      <FocusSwitchModal
        conflict={switchConflict}
        onCancel={() => setSwitchConflict(null)}
        onChoose={(action) => {
          if (!switchConflict) return;
          void handleStartFocus(switchConflict.targetWorkItemId, action);
        }}
      />

      <CelebrationOverlay
        event={celebration}
        style={celebrationStyle}
        onDone={() => setCelebration(null)}
      />
    </I18nProvider>
  );
}

function FocusSwitchModal({
  conflict,
  onCancel,
  onChoose,
}: {
  conflict: { targetWorkItemId: string; activeTitle: string } | null;
  onCancel: () => void;
  onChoose: (action: 'finish_previous' | 'discard_previous') => void;
}) {
  const { t } = useI18n();
  if (!conflict) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onCancel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 shadow-2xl dark:bg-slate-900"
      >
        <h3 className="text-base font-bold">{t.focus.switchTitle}</h3>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {t.focus.switchBody} <strong>{conflict.activeTitle}</strong>
        </p>
        <div className="space-y-2 pt-1">
          <button
            type="button"
            onClick={() => onChoose('finish_previous')}
            className="w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white"
          >
            {t.focus.switchFinishAndStart}
          </button>
          <button
            type="button"
            onClick={() => onChoose('discard_previous')}
            className="w-full rounded-xl border border-rose-200 px-4 py-2.5 text-sm font-semibold text-rose-600 dark:border-rose-900"
          >
            {t.focus.switchDiscardAndStart}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="w-full rounded-xl border border-slate-200 px-4 py-2 text-sm dark:border-slate-700"
          >
            {t.app.cancel}
          </button>
        </div>
      </div>
    </div>
  );
}
