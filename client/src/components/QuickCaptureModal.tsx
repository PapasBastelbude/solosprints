import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Plus, X } from 'lucide-react';
import type { GoalWithMilestones, MilestoneWithProgress, Project } from '@solo-sprints/shared';
import { api } from '../api/client.js';
import { useI18n } from '../i18n/index.js';
import { MilestoneOptions } from './MilestoneOptions.js';

export interface QuickCaptureDraft {
  title: string;
  projectId: string | null;
  milestoneId: string | null;
  pinnedForToday: boolean;
}

interface Props {
  open: boolean;
  projects: Project[];
  goals: GoalWithMilestones[];
  milestones: MilestoneWithProgress[];
  onClose: () => void;
  onCaptured: () => void;
  onExpandToFullDialog: (draft: QuickCaptureDraft) => void;
}

export function QuickCaptureModal({
  open,
  projects,
  goals,
  milestones,
  onClose,
  onCaptured,
  onExpandToFullDialog,
}: Props) {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState<string>('');
  const [milestoneId, setMilestoneId] = useState<string>('');
  const [pinnedForToday, setPinnedForToday] = useState(false);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setTitle('');
      setProjectId('');
      setMilestoneId('');
      setPinnedForToday(false);
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      await api.quickCapture({
        title: title.trim(),
        projectId: projectId || null,
        milestoneId: milestoneId || null,
        pinnedForToday,
      });
      onCaptured();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-t-2xl bg-white p-5 pb-[calc(1.25rem+var(--safe-bottom))] shadow-2xl dark:bg-slate-900 sm:rounded-2xl sm:pb-5"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{t.app.quickCapture}</h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                onExpandToFullDialog({
                  title,
                  projectId: projectId || null,
                  milestoneId: milestoneId || null,
                  pinnedForToday,
                })
              }
              title={t.app.expandTaskDialog}
              aria-label={t.app.expandTaskDialog}
              className="rounded-full p-2 text-slate-500 transition hover:bg-slate-100 hover:text-accent dark:hover:bg-slate-800"
            >
              <Maximize2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t.app.close}
              className="rounded-full p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <input
          ref={inputRef}
          type="text"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t.app.quickCapturePlaceholder}
          className="mb-3 w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-3 text-base outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-800"
        />

        <div className="mb-4 flex flex-wrap items-center gap-2">
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            aria-label={t.task.project}
            className="min-w-[150px] flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">{t.app.noProjectInbox}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          {milestones.length > 0 && (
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
              aria-label={t.task.milestone}
              className="min-w-[150px] flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">{t.app.noMilestone}</option>
              <MilestoneOptions projects={projects} goals={goals} milestones={milestones} />
            </select>
          )}

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-700">
            <input
              type="checkbox"
              checked={pinnedForToday}
              onChange={(e) => setPinnedForToday(e.target.checked)}
              className="h-4 w-4 rounded accent-blue-600"
            />
            <span>{t.app.capturePinnedToday}</span>
          </label>
        </div>

        <button
          type="submit"
          disabled={!title.trim() || saving}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          <Plus className="h-5 w-5" />
          <span>{t.app.captureButton}</span>
        </button>
      </form>
    </div>
  );
}
