import React, { useState } from 'react';
import {
  CalendarCheck,
  CheckSquare,
  FolderKanban,
  History,
  Kanban,
  Layers,
  Menu,
  Play,
  Plus,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import type { FocusSessionDetail } from '@solo-sprints/shared';
import { formatDurationHms, useFocusTimer } from '../hooks/useFocusTimer.js';
import { useI18n } from '../i18n/index.js';

export type NavTab =
  | 'today'
  | 'sprint'
  | 'backlog'
  | 'rituals'
  | 'sidequests'
  | 'projects'
  | 'history'
  | 'settings';

interface Props {
  activeTab: NavTab;
  onChangeTab: (tab: NavTab) => void;
  onOpenQuickCapture: () => void;
  activeFocus: FocusSessionDetail | null;
  onOpenFocusOverlay: () => void;
  overdueSprintName: string | null;
  onOpenSprintComplete: () => void;
  children: React.ReactNode;
}

export function Layout({
  activeTab,
  onChangeTab,
  onOpenQuickCapture,
  activeFocus,
  onOpenFocusOverlay,
  overdueSprintName,
  onOpenSprintComplete,
  children,
}: Props) {
  const { t } = useI18n();
  const [moreDrawerOpen, setMoreDrawerOpen] = useState(false);
  const elapsedSeconds = useFocusTimer(activeFocus);

  const primaryTabs: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'today', label: t.nav.today, icon: <Sun className="h-5 w-5" /> },
    { id: 'sprint', label: t.nav.sprint, icon: <Kanban className="h-5 w-5" /> },
    { id: 'backlog', label: t.nav.backlog, icon: <Layers className="h-5 w-5" /> },
    { id: 'rituals', label: t.nav.rituals, icon: <CalendarCheck className="h-5 w-5" /> },
  ];

  const secondaryTabs: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'sidequests', label: t.nav.sidequests, icon: <CheckSquare className="h-5 w-5" /> },
    { id: 'projects', label: t.nav.projects, icon: <FolderKanban className="h-5 w-5" /> },
    { id: 'history', label: t.nav.history, icon: <History className="h-5 w-5" /> },
    { id: 'settings', label: t.nav.settings, icon: <Settings className="h-5 w-5" /> },
  ];

  const isMoreActive = secondaryTabs.some((st) => st.id === activeTab);

  return (
    <div className="tech-shell flex min-h-[100dvh] flex-col text-slate-900 dark:text-slate-100 lg:flex-row">
      {/* Desktop / Wide Tablet Sidebar */}
      <aside className="tech-glass hidden w-60 shrink-0 flex-col border-r border-slate-200/80 p-4 dark:border-slate-800/80 lg:flex">
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: 'var(--ui-detail)' }}
            />
            <span className="font-mono-tech text-base font-bold tracking-tight uppercase">
              {t.app.name}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenQuickCapture}
            aria-label={t.app.quickCapture}
            className="btn-accent rounded-xl p-2"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1">
          {[...primaryTabs, ...secondaryTabs].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeTab(tab.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'pill-accent font-semibold'
                    : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800/90 dark:hover:text-white'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Persistent Top Banners (Active Focus & Overdue Sprint) */}
        <div className="sticky top-0 z-30 pt-[var(--safe-top)]">
          {activeFocus && (
            <button
              type="button"
              onClick={onOpenFocusOverlay}
              className="flex w-full items-center justify-between bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-sm dark:bg-blue-700"
            >
              <span className="flex items-center gap-2 truncate">
                <Play className="h-3.5 w-3.5 fill-current text-emerald-400" />
                <span className="truncate">
                  {activeFocus.workItemTitle} (
                  {activeFocus.status === 'paused' ? t.today.paused : t.today.running})
                </span>
              </span>
              <span className="tabular-nums ml-2 shrink-0 font-bold">
                {formatDurationHms(elapsedSeconds)} · {t.today.resumeFocus}
              </span>
            </button>
          )}

          {overdueSprintName && (
            <div className="flex items-center justify-between gap-2 bg-amber-100 px-4 py-2 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              <span className="truncate">
                {overdueSprintName}: {t.sprint.overdueBanner}
              </span>
              <button
                type="button"
                onClick={onOpenSprintComplete}
                className="shrink-0 rounded-lg bg-amber-600 px-2.5 py-1 font-semibold text-white"
              >
                {t.sprint.completeSprint}
              </button>
            </div>
          )}
        </div>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-4 pb-24 lg:px-6 lg:pb-6">
          {children}
        </main>
      </div>

      {/* Mobile Floating Quick Capture Button */}
      <button
        type="button"
        onClick={onOpenQuickCapture}
        aria-label={t.app.quickCapture}
        className="btn-accent fixed bottom-[calc(4.6rem+var(--safe-bottom))] right-4 z-30 flex h-12 w-12 items-center justify-center rounded-full shadow-lg lg:hidden"
      >
        <Plus className="h-6 w-6" />
      </button>

      {/* Mobile Bottom Tab Navigation */}
      <nav className="tech-glass fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-slate-200/80 px-1 pb-[var(--safe-bottom)] dark:border-slate-800/80 lg:hidden">
        {primaryTabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setMoreDrawerOpen(false);
                onChangeTab(tab.id);
              }}
              className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${
                active ? 'text-accent font-semibold' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMoreDrawerOpen((v) => !v)}
          className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${
            isMoreActive || moreDrawerOpen
              ? 'text-accent font-semibold'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Menu className="h-5 w-5" />
          <span>{t.nav.more}</span>
        </button>
      </nav>

      {/* Mobile "More" Drawer */}
      {moreDrawerOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end bg-black/40 lg:hidden"
          onClick={() => setMoreDrawerOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full rounded-t-2xl bg-white p-4 pb-[calc(1.25rem+var(--safe-bottom))] shadow-2xl dark:bg-slate-900"
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="font-semibold">{t.nav.more}</span>
              <button
                type="button"
                onClick={() => setMoreDrawerOpen(false)}
                className="rounded-lg p-1.5 text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {secondaryTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setMoreDrawerOpen(false);
                    onChangeTab(tab.id);
                  }}
                  className={`flex items-center gap-2.5 rounded-xl border p-3 text-sm font-medium ${
                    activeTab === tab.id
                      ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
