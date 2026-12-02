import React, { useState } from 'react';
import {
  CalendarPlus,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Play,
  Plus,
  SkipForward,
  Trash2,
} from 'lucide-react';
import type {
  PruneRitualsResult,
  RecurrenceFrequency,
  RitualOccurrence,
  RitualTemplate,
  RitualType,
} from '@solo-sprints/shared';
import { api } from '../api/client.js';
import { GoogleCalendarButton } from '../components/GoogleCalendarButton.js';
import { RitualTemplateEditorModal } from '../components/RitualTemplateEditorModal.js';
import { useI18n } from '../i18n/index.js';

interface Props {
  templates: RitualTemplate[];
  occurrences: RitualOccurrence[];
  hasGoogleConnected: boolean;
  onRefresh: () => Promise<void>;
  onStartRitualRunner: (occ: RitualOccurrence) => void;
}

const RITUAL_TYPES: RitualType[] = [
  'planning',
  'daily',
  'refinement',
  'review',
  'retrospective',
];

export function RitualsPage({
  templates,
  occurrences,
  hasGoogleConnected,
  onRefresh,
  onStartRitualRunner,
}: Props) {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<'scheduled' | 'history' | 'templates'>('scheduled');
  const [schedTemplateId, setSchedTemplateId] = useState(templates[0]?.id || '');
  const [schedAt, setSchedAt] = useState(() => new Date().toISOString().slice(0, 16));
  const [schedFreq, setSchedFreq] = useState<RecurrenceFrequency>('weekly');

  // History collapse/expand state (default: all collapsed!)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  // Prune state
  const [pruneMode, setPruneMode] = useState<'days' | 'sprints'>('days');
  const [pruneValue, setPruneValue] = useState('30');
  const [prunePreview, setPrunePreview] = useState<PruneRitualsResult | null>(null);

  // Template modal editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<RitualTemplate | null>(null);

  const handleQuickStart = async (type: RitualType) => {
    const tpl = templates.find((x) => x.type === type);
    const occ = await api.createRitualOccurrence({
      templateId: tpl?.id ?? null,
      type,
      title: tpl?.name || t.rituals.types[type],
      startImmediately: true,
    });
    await onRefresh();
    onStartRitualRunner(occ);
  };

  const handleSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const tpl = templates.find((x) => x.id === schedTemplateId) || templates[0];
    if (!tpl) return;
    await api.createRitualOccurrence({
      templateId: tpl.id,
      scheduledAt: new Date(schedAt).toISOString(),
      recurrence: { frequency: schedFreq },
    });
    await onRefresh();
  };

  const handleSkip = async (id: string) => {
    await api.updateRitualOccurrence(id, { status: 'skipped' });
    await onRefresh();
  };

  const scheduled = occurrences.filter((o) => o.status === 'scheduled');
  const history = occurrences.filter((o) => o.status === 'completed');

  const toggleHistoryItem = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handlePruneDryRun = async () => {
    const val = Math.max(0, Number.parseInt(pruneValue, 10) || 0);
    const res = await api.pruneRitualOccurrences({ mode: pruneMode, value: val, dryRun: true });
    setPrunePreview(res);
  };

  const handlePruneExecute = async () => {
    const val = Math.max(0, Number.parseInt(pruneValue, 10) || 0);
    await api.pruneRitualOccurrences({ mode: pruneMode, value: val, dryRun: false });
    setPrunePreview(null);
    await onRefresh();
  };

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{t.rituals.title}</h1>
      </header>

      {/* Instant In-App Ritual Launchers */}
      <section className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {RITUAL_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            onClick={() => handleQuickStart(type)}
            className="tech-card tech-interactive group flex items-center justify-center gap-1.5 rounded-xl px-3 py-3 text-sm font-semibold hover:border-accent"
          >
            <Play className="h-3.5 w-3.5 text-accent transition-transform group-hover:scale-110" />
            <span className="transition-colors group-hover:text-accent">{t.rituals.types[type]}</span>
          </button>
        ))}
      </section>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            { id: 'scheduled', label: t.rituals.scheduled },
            { id: 'history', label: t.rituals.history },
            { id: 'templates', label: t.rituals.templates },
          ] as const
        ).map((tb) => (
          <button
            key={tb.id}
            type="button"
            onClick={() => setSubTab(tb.id)}
            className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
              subTab === tb.id
                ? 'btn-accent'
                : 'tech-card text-slate-700 dark:text-slate-300'
            }`}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {subTab === 'scheduled' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSchedule}
            className="tech-card flex flex-wrap items-end gap-2 rounded-2xl p-3.5"
          >
            <div className="min-w-[160px] flex-1">
              <label className="mb-1 block text-xs font-medium text-slate-500">Vorlage</label>
              <select
                value={schedTemplateId}
                onChange={(e) => setSchedTemplateId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              >
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Start</label>
              <input
                type="datetime-local"
                value={schedAt}
                onChange={(e) => setSchedAt(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">
                {t.sidequests.recurrence}
              </label>
              <select
                value={schedFreq}
                onChange={(e) => setSchedFreq(e.target.value as RecurrenceFrequency)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              >
                {(['none', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly'] as const).map(
                  (f) => (
                    <option key={f} value={f}>
                      {t.sidequests.frequencies[f]}
                    </option>
                  )
                )}
              </select>
            </div>

            <button
              type="submit"
              className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold"
            >
              <CalendarPlus className="h-4 w-4" />
              <span>{t.rituals.scheduleNew}</span>
            </button>
          </form>

          <div className="space-y-2">
            {scheduled.map((occ) => (
              <div
                key={occ.id}
                className="tech-card flex flex-wrap items-center justify-between gap-2 rounded-xl p-3.5"
              >
                <div>
                  <span className="font-mono-tech text-[11px] font-semibold uppercase text-detail">
                    {t.rituals.types[occ.type]}
                  </span>
                  <h3 className="font-semibold">{occ.title}</h3>
                  <p className="font-mono-tech text-xs text-slate-500">
                    {new Date(occ.scheduledAt).toLocaleString()} · {occ.durationMinutes}{' '}
                    {t.app.minutesShort}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <GoogleCalendarButton
                    title={`[Solo Sprints] ${occ.title}`}
                    startIso={occ.scheduledAt}
                    durationMinutes={occ.durationMinutes}
                    description={occ.notes}
                    recurrence={occ.recurrence}
                    icsDownloadUrl={`/api/v1/calendar/event.ics?type=ritual&id=${occ.id}`}
                    hasGoogleConnected={hasGoogleConnected}
                    compact
                  />
                  <button
                    type="button"
                    onClick={() => handleSkip(occ.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium dark:border-slate-700"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                    <span>{t.rituals.skip}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onStartRitualRunner(occ)}
                    className="btn-accent inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>{t.today.startRitual}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'history' && (
        <div className="space-y-3">
          {/* Collapse/Expand + Prune Toolbar */}
          <div className="tech-card flex flex-wrap items-center justify-between gap-2 rounded-2xl p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setExpandedIds(new Set(history.map((h) => h.id)))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                <ChevronsUpDown className="h-3.5 w-3.5" />
                <span>{t.rituals.expandAll}</span>
              </button>
              <button
                type="button"
                onClick={() => setExpandedIds(new Set())}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                <ChevronsDownUp className="h-3.5 w-3.5" />
                <span>{t.rituals.collapseAll}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-medium text-slate-500">{t.rituals.pruneOlderThan}</span>
              <input
                type="number"
                min={0}
                value={pruneValue}
                onChange={(e) => {
                  setPruneValue(e.target.value);
                  setPrunePreview(null);
                }}
                className="font-mono-tech w-14 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
              <select
                value={pruneMode}
                onChange={(e) => {
                  setPruneMode(e.target.value as 'days' | 'sprints');
                  setPrunePreview(null);
                }}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="days">{t.rituals.pruneDays}</option>
                <option value="sprints">{t.rituals.pruneSprints}</option>
              </select>
              <button
                type="button"
                onClick={handlePruneDryRun}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t.rituals.pruneRun}</span>
              </button>
            </div>
          </div>

          {prunePreview && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs dark:border-amber-800 dark:bg-amber-950/50">
              <span className="font-semibold">
                {prunePreview.count} {t.rituals.history} ({pruneValue}{' '}
                {pruneMode === 'days' ? t.rituals.pruneDays : t.rituals.pruneSprints})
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
                    className="rounded-lg bg-rose-600 px-3 py-1 font-semibold text-white"
                  >
                    {t.rituals.pruneConfirm} ({prunePreview.count})
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Collapsible History Entries */}
          <div className="space-y-2">
            {history.map((occ) => {
              const isExpanded = expandedIds.has(occ.id);
              return (
                <div key={occ.id} className="tech-card tech-interactive overflow-hidden rounded-xl">
                  <button
                    type="button"
                    onClick={() => toggleHistoryItem(occ.id)}
                    className="group flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-accent" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
                      )}
                      <span className="badge-detail rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase">
                        {t.rituals.types[occ.type]}
                      </span>
                      <span className="truncate font-semibold transition-colors group-hover:text-accent">
                        {occ.title}
                      </span>
                    </div>
                    <span className="font-mono-tech shrink-0 text-xs text-slate-500">
                      {occ.completedAt ? new Date(occ.completedAt).toLocaleString() : ''}
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="space-y-1.5 border-t border-slate-200 px-4 py-3 text-sm dark:border-slate-800">
                      {occ.answersSnapshot.map((a) => (
                        <div
                          key={a.questionId}
                          className="rounded-lg bg-slate-50 p-2.5 dark:bg-slate-800/80"
                        >
                          <p className="text-xs font-semibold text-slate-500">
                            {a.promptSnapshot}
                          </p>
                          <p className="mt-0.5 whitespace-pre-line">{a.answer || '—'}</p>
                        </div>
                      ))}
                      {occ.notes && (
                        <p className="rounded-lg bg-slate-50 p-2 text-xs text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
                          {occ.notes}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Clean Heading-Only Template List -> Click to Open Full Modal Editor */}
      {subTab === 'templates' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setEditingTemplate(null);
                setEditorOpen(true);
              }}
              className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
            >
              <Plus className="h-4 w-4" />
              <span>{t.rituals.newTemplate}</span>
            </button>
          </div>

          <div className="space-y-2">
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  setEditingTemplate(tpl);
                  setEditorOpen(true);
                }}
                className="tech-card tech-interactive group flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3.5 text-left hover:border-accent"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="badge-detail rounded-md px-2 py-0.5 text-[11px] font-bold uppercase">
                    {t.rituals.types[tpl.type]}
                  </span>
                  <span className="truncate text-base font-semibold transition-colors group-hover:text-accent">
                    {tpl.name}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2 text-xs text-slate-500">
                  <span className="font-mono-tech">{tpl.questions.length} Felder</span>
                  <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      <RitualTemplateEditorModal
        open={editorOpen}
        template={editingTemplate}
        onClose={() => setEditorOpen(false)}
        onSaved={onRefresh}
      />
    </div>
  );
}
