import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  FileText,
  Layers,
  ListChecks,
  Plus,
  Rocket,
  Trash2,
  X,
} from 'lucide-react';
import type {
  RecurrenceFrequency,
  RitualFieldType,
  RitualQuestion,
  RitualTemplate,
  RitualType,
} from '@solo-sprints/shared';
import { api } from '../api/client.js';
import { useI18n } from '../i18n/index.js';

interface Props {
  open: boolean;
  template: RitualTemplate | null; // null = creating a brand-new template
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const RITUAL_TYPES: RitualType[] = [
  'planning',
  'daily',
  'refinement',
  'review',
  'retrospective',
];

export function RitualTemplateEditorModal({ open, template, onClose, onSaved }: Props) {
  const { t, lang } = useI18n();
  const [type, setType] = useState<RitualType>('daily');
  const [name, setName] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('15');
  const [frequency, setFrequency] = useState<RecurrenceFrequency>('weekly');
  const [questions, setQuestions] = useState<RitualQuestion[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (template) {
      setType(template.type);
      setName(template.name);
      setDurationMinutes(String(template.defaultDurationMinutes));
      setFrequency(template.recurrence?.frequency || 'none');
      setQuestions(template.questions.map((q) => ({ ...q, fieldType: q.fieldType || 'text' })));
    } else {
      setType('daily');
      setName('');
      setDurationMinutes('15');
      setFrequency('weekly');
      setQuestions([
        {
          id: `field-${crypto.randomUUID().slice(0, 8)}`,
          fieldType: 'text',
          promptDe: '',
          promptEn: '',
        },
      ]);
    }
  }, [open, template]);

  if (!open) return null;

  const addField = (fieldType: RitualFieldType) => {
    const defaultLabelDe: Record<RitualFieldType, string> = {
      text: '',
      create_sprint_ticket: 'Neues Ticket für aktuellen Sprint',
      create_backlog_ticket: 'Neues Ticket für Backlog',
      create_sidequest: 'Neue Sidequest',
    };
    const defaultLabelEn: Record<RitualFieldType, string> = {
      text: '',
      create_sprint_ticket: 'New ticket for current Sprint',
      create_backlog_ticket: 'New ticket for Backlog',
      create_sidequest: 'New Sidequest',
    };
    setQuestions((prev) => [
      ...prev,
      {
        id: `f-${crypto.randomUUID().slice(0, 8)}`,
        fieldType,
        promptDe: defaultLabelDe[fieldType],
        promptEn: defaultLabelEn[fieldType],
      },
    ]);
  };

  const moveField = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= questions.length) return;
    const copy = [...questions];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    setQuestions(copy);
  };

  const updateField = (index: number, patch: Partial<RitualQuestion>) => {
    setQuestions((prev) => prev.map((q, idx) => (idx === index ? { ...q, ...patch } : q)));
  };

  const removeField = (index: number) => {
    setQuestions((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSave = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      const cleanedQuestions = questions
        .map((q) => {
          const promptDe = q.promptDe.trim() || q.promptEn.trim();
          const promptEn = q.promptEn.trim() || q.promptDe.trim();
          return {
            ...q,
            fieldType: q.fieldType || 'text',
            promptDe,
            promptEn,
          };
        })
        .filter((q) => q.promptDe.length > 0);

      const duration = Math.max(1, Number.parseInt(durationMinutes, 10) || 15);
      const recurrence = frequency === 'none' ? null : { frequency };

      if (template) {
        await api.updateRitualTemplate(template.id, {
          name: name.trim(),
          defaultDurationMinutes: duration,
          recurrence,
          questions: cleanedQuestions,
        });
      } else {
        await api.createRitualTemplate({
          type,
          name: name.trim(),
          defaultDurationMinutes: duration,
          recurrence,
          questions: cleanedQuestions,
        });
      }
      await onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const fieldIcon = (ft: RitualFieldType) => {
    switch (ft) {
      case 'create_sprint_ticket':
        return <Rocket className="h-3.5 w-3.5 text-accent" />;
      case 'create_backlog_ticket':
        return <Layers className="h-3.5 w-3.5 text-detail" />;
      case 'create_sidequest':
        return <ListChecks className="h-3.5 w-3.5 text-emerald-500" />;
      default:
        return <FileText className="h-3.5 w-3.5 text-slate-400" />;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="tech-card flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <span className="font-mono-tech text-[11px] font-semibold uppercase tracking-wider text-detail">
              {template ? t.rituals.editTemplate : t.rituals.newTemplate}
            </span>
            <h2 className="text-lg font-bold">{name || t.rituals.newTemplate}</h2>
          </div>
          <div className="flex items-center gap-1">
            {template && (
              <button
                type="button"
                title={t.rituals.duplicate}
                onClick={async () => {
                  await api.duplicateRitualTemplate(template.id);
                  await onSaved();
                  onClose();
                }}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Copy className="h-4 w-4" />
              </button>
            )}
            {template && !template.isDefault && (
              <button
                type="button"
                title={t.app.delete}
                onClick={async () => {
                  await api.deleteRitualTemplate(template.id);
                  await onSaved();
                  onClose();
                }}
                className="rounded-lg p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">
                {t.task.title}
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t.settings.templateNamePlaceholder}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold dark:border-slate-700 dark:bg-slate-800"
              />
            </div>

            {!template && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">Typ</label>
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value as RitualType)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                >
                  {RITUAL_TYPES.map((rt) => (
                    <option key={rt} value={rt}>
                      {t.rituals.types[rt]}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">
                {t.rituals.durationMinutes}
              </label>
              <input
                type="number"
                min={1}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">
                {t.sidequests.recurrence}
              </label>
              <select
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as RecurrenceFrequency)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              >
                {(
                  ['none', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly'] as const
                ).map((f) => (
                  <option key={f} value={f}>
                    {t.sidequests.frequencies[f]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Fields Builder */}
          <div className="space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                {t.rituals.fieldsTitle} ({questions.length})
              </h3>
            </div>

            <div className="space-y-2">
              {questions.map((q, idx) => {
                const ft: RitualFieldType = q.fieldType || 'text';
                const currentPrompt = lang === 'en' ? q.promptEn : q.promptDe;
                return (
                  <div
                    key={q.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-700/70 dark:bg-slate-800/60"
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                        <span className="font-mono-tech text-slate-400">#{idx + 1}</span>
                        {fieldIcon(ft)}
                        <span>{t.rituals.fieldTypes[ft]}</span>
                      </span>

                      <div className="flex items-center gap-1">
                        <select
                          value={ft}
                          onChange={(e) =>
                            updateField(idx, { fieldType: e.target.value as RitualFieldType })
                          }
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900"
                        >
                          {(
                            [
                              'text',
                              'create_sprint_ticket',
                              'create_backlog_ticket',
                              'create_sidequest',
                            ] as const
                          ).map((opt) => (
                            <option key={opt} value={opt}>
                              {t.rituals.fieldTypes[opt]}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveField(idx, -1)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-slate-700"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === questions.length - 1}
                          onClick={() => moveField(idx, 1)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-slate-700"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeField(idx)}
                          className="rounded p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <input
                      type="text"
                      value={currentPrompt}
                      onChange={(e) =>
                        updateField(
                          idx,
                          lang === 'en'
                            ? {
                                promptEn: e.target.value,
                                promptDe: q.promptDe || e.target.value,
                              }
                            : {
                                promptDe: e.target.value,
                                promptEn: q.promptEn || e.target.value,
                              }
                        )
                      }
                      placeholder={t.rituals.fieldLabelPlaceholder}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => addField('text')}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t.rituals.addFieldText}</span>
              </button>
              <button
                type="button"
                onClick={() => addField('create_sprint_ticket')}
                className="pill-accent inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
              >
                <Rocket className="h-3.5 w-3.5" />
                <span>{t.rituals.addFieldSprintTicket}</span>
              </button>
              <button
                type="button"
                onClick={() => addField('create_backlog_ticket')}
                className="badge-detail inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
              >
                <Layers className="h-3.5 w-3.5" />
                <span>{t.rituals.addFieldBacklogTicket}</span>
              </button>
              <button
                type="button"
                onClick={() => addField('create_sidequest')}
                className="inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
              >
                <ListChecks className="h-3.5 w-3.5" />
                <span>{t.rituals.addFieldSidequest}</span>
              </button>
            </div>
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
            disabled={!name.trim() || saving}
            onClick={handleSave}
            className="btn-accent rounded-xl px-5 py-2 text-sm font-semibold disabled:opacity-50"
          >
            {t.app.save}
          </button>
        </div>
      </div>
    </div>
  );
}
