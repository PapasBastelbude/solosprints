import React, { useEffect, useState } from 'react';
import {
  CalendarCheck,
  Check,
  Copy,
  Database,
  Download,
  Palette,
  Plug,
  RefreshCw,
  Sparkles,
  Upload,
} from 'lucide-react';
import type {
  ImportDryRunResult,
  Language,
  SizeMinutesMap,
  SprintTemplate,
  TextScale,
  ThemePreference,
  WorkspaceSettings,
} from '@solo-sprints/shared';
import { api } from '../api/client.js';
import type { CelebrationStyle } from '../components/CelebrationOverlay.js';
import { useI18n } from '../i18n/index.js';

interface Props {
  settings: WorkspaceSettings;
  templates: SprintTemplate[];
  celebrationStyle: CelebrationStyle;
  onChangeCelebrationStyle: (style: CelebrationStyle) => void;
  onPreviewCelebration: () => void;
  onRefresh: () => Promise<void>;
}

const RECOMMENDED_GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
];

export function SettingsPage({
  settings,
  templates,
  celebrationStyle,
  onChangeCelebrationStyle,
  onPreviewCelebration,
  onRefresh,
}: Props) {
  const { t, lang } = useI18n();
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [geminiModel, setGeminiModel] = useState(settings.geminiModel);
  const [geminiStatus, setGeminiStatus] = useState<string | null>(null);
  const [availableGeminiModels, setAvailableGeminiModels] = useState<
    Array<{ id: string; displayName: string }>
  >([]);
  const [loadingGeminiModels, setLoadingGeminiModels] = useState(false);
  const [geminiModelsMsg, setGeminiModelsMsg] = useState<string | null>(null);

  const [googleClientId, setGoogleClientId] = useState('');
  const [googleClientSecret, setGoogleClientSecret] = useState('');
  const [justConnected, setJustConnected] = useState(
    () => new URLSearchParams(window.location.search).get('googleConnected') === '1'
  );
  const [syncingGoogle, setSyncingGoogle] = useState(false);
  const [syncResultMsg, setSyncResultMsg] = useState<string | null>(null);
  const [oauthErrorMsg, setOauthErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!justConnected) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('googleConnected');
    window.history.replaceState({}, '', url.pathname + url.search);
  }, [justConnected]);

  const [sizes, setSizes] = useState<SizeMinutesMap>(settings.sizeMinutes);
  const [primaryColor, setPrimaryColor] = useState(settings.uiPrimaryColor || '#2563eb');
  const [detailColor, setDetailColor] = useState(settings.uiDetailColor || '#06b6d4');
  const [surfaceColor, setSurfaceColor] = useState(settings.uiSurfaceColor || '#0b1120');

  useEffect(() => {
    setGeminiModel(settings.geminiModel);
    setSizes(settings.sizeMinutes);
    setPrimaryColor(settings.uiPrimaryColor || '#2563eb');
    setDetailColor(settings.uiDetailColor || '#06b6d4');
    setSurfaceColor(settings.uiSurfaceColor || '#0b1120');
  }, [
    settings.geminiModel,
    settings.sizeMinutes,
    settings.uiPrimaryColor,
    settings.uiDetailColor,
    settings.uiSurfaceColor,
  ]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [importPayload, setImportPayload] = useState<unknown>(null);
  const [dryRunResult, setDryRunResult] = useState<ImportDryRunResult | null>(null);

  const [newTplName, setNewTplName] = useState('');
  const [newTplHours, setNewTplHours] = useState('6');
  const [newTplBuf, setNewTplBuf] = useState('60');
  const [mcpConfigTab, setMcpConfigTab] = useState<'http' | 'stdio'>('http');
  const [testingMcp, setTestingMcp] = useState(false);
  const [mcpTestMsg, setMcpTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const copyText = (id: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const icsFeedUrl = `${window.location.origin}/api/v1/calendar/feed.ics?token=${settings.calendarFeedToken}`;
  const quickCaptureUrl = `${window.location.origin}/api/v1/work-items/quick-capture`;
  const googleRedirectUri = `${window.location.origin}/api/v1/calendar/google/callback`;
  const mcpUrl = `${window.location.origin}/mcp`;
  const mcpHttpConfigJson = JSON.stringify(
    {
      mcpServers: {
        'solo-sprints': {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${settings.apiToken}`,
          },
        },
      },
    },
    null,
    2
  );
  const mcpRemoteArgs = ['-y', 'mcp-remote', mcpUrl];
  if (window.location.protocol === 'http:') {
    mcpRemoteArgs.push('--allow-http');
  }
  mcpRemoteArgs.push('--header', `Authorization: Bearer ${settings.apiToken}`);
  const mcpStdioConfigJson = JSON.stringify(
    {
      mcpServers: {
        'solo-sprints': {
          command: 'npx',
          args: mcpRemoteArgs,
        },
      },
    },
    null,
    2
  );

  const handleTestMcp = async () => {
    setTestingMcp(true);
    setMcpTestMsg(null);
    try {
      const res = await fetch('/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.apiToken}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      const payload = (await res.json()) as {
        result?: { tools?: unknown[] };
        error?: { message?: string };
      };
      if (!res.ok || payload.error) {
        throw new Error(payload.error?.message || `HTTP ${res.status}`);
      }
      const toolCount = payload.result?.tools?.length ?? 0;
      setMcpTestMsg({
        ok: true,
        text:
          lang === 'de'
            ? `✓ Verbunden — ${toolCount} MCP-Tools bereit`
            : `✓ Connected — ${toolCount} MCP tools ready`,
      });
    } catch (err) {
      setMcpTestMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'MCP connection failed',
      });
    } finally {
      setTestingMcp(false);
    }
  };

  const handleRegenerateApiToken = async () => {
    if (!window.confirm(t.settings.mcpRegenerateConfirm)) return;
    await api.updateSettings({ regenerateApiToken: true });
    setMcpTestMsg(null);
    await onRefresh();
  };
  const host = window.location.hostname;
  const isRawIpHost = /^(\d+\.){3}\d+$/.test(host) || host.includes(':');

  const handleSaveSizes = async () => {
    await api.updateSettings({ sizeMinutes: sizes });
    await onRefresh();
  };

  const handleSaveGemini = async () => {
    const cleanModel = geminiModel.trim().replace(/^models\//i, '').trim() || 'gemini-3.8-flash';
    await api.updateSettings({
      ...(geminiKeyInput.trim() ? { geminiApiKey: geminiKeyInput.trim() } : {}),
      geminiModel: cleanModel,
    });
    setGeminiModel(cleanModel);
    setGeminiKeyInput('');
    await onRefresh();
  };

  const handleTestGemini = async () => {
    setGeminiStatus('…');
    try {
      const res = await api.testGemini(geminiKeyInput.trim() || undefined, geminiModel);
      setGeminiStatus(res.ok ? `✓ ${res.message}` : `✕ ${res.message}`);
    } catch (err) {
      setGeminiStatus(`✕ ${err instanceof Error ? err.message : 'Error'}`);
    }
  };

  const handleLoadGeminiModels = async () => {
    setLoadingGeminiModels(true);
    setGeminiModelsMsg(null);
    try {
      const res = await api.listGeminiModels(geminiKeyInput.trim() || undefined);
      if (res.ok && res.models.length > 0) {
        setAvailableGeminiModels(res.models);
        setGeminiModelsMsg(`${t.settings.geminiModelsLoaded} (${res.models.length})`);
        const normalizedCurrent = geminiModel.trim().replace(/^models\//i, '').trim();
        if (!res.models.some((m) => m.id === normalizedCurrent)) {
          setGeminiModel(res.models[0]!.id);
        }
      } else {
        setGeminiModelsMsg(res.message || '0');
      }
    } catch (err) {
      setGeminiModelsMsg(err instanceof Error ? err.message : 'Error');
    } finally {
      setLoadingGeminiModels(false);
    }
  };

  const handleSaveGoogleOAuth = async () => {
    setOauthErrorMsg(null);
    await api.updateSettings({
      ...(googleClientId.trim() ? { googleClientId: googleClientId.trim() } : {}),
      ...(googleClientSecret.trim() ? { googleClientSecret: googleClientSecret.trim() } : {}),
    });
    setGoogleClientId('');
    setGoogleClientSecret('');
    await onRefresh();
  };

  const handleConnectGoogle = async () => {
    setOauthErrorMsg(null);
    try {
      const { url } = await api.getGoogleAuthUrl();
      window.location.href = url;
    } catch (err) {
      setOauthErrorMsg(err instanceof Error ? err.message : 'OAuth error');
    }
  };

  const handleManualGoogleSync = async () => {
    setSyncingGoogle(true);
    setSyncResultMsg(null);
    setOauthErrorMsg(null);
    try {
      const res = await api.syncGoogleCalendar();
      setSyncResultMsg(
        lang === 'en'
          ? `Synced "${res.calendarName}": +${res.created} created, ${res.updated} updated, ${res.deleted} removed (${res.totalActive} active)`
          : `„${res.calendarName}“ synchronisiert: +${res.created} neu, ${res.updated} aktualisiert, ${res.deleted} entfernt (${res.totalActive} aktiv)`
      );
      await onRefresh();
    } catch (err) {
      setOauthErrorMsg(err instanceof Error ? err.message : 'Sync failed');
      await onRefresh();
    } finally {
      setSyncingGoogle(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = JSON.parse(text);
    setImportPayload(parsed);
    const preview = await api.importWorkspace(parsed, true);
    setDryRunResult(preview);
  };

  const handleApplyImport = async () => {
    if (!importPayload) return;
    await api.importWorkspace(importPayload, false);
    setImportPayload(null);
    setDryRunResult(null);
    await onRefresh();
  };

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{t.settings.title}</h1>
      </header>

      {/* Appearance & Language */}
      <section className="tech-card space-y-4 rounded-2xl p-4">
        <h2 className="font-semibold">{t.settings.appearance}</h2>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              {t.settings.language}
            </label>
            <select
              value={settings.language}
              onChange={async (e) => {
                await api.updateSettings({ language: e.target.value as Language });
                await onRefresh();
              }}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="de">Deutsch</option>
              <option value="en">English</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              {t.settings.theme}
            </label>
            <select
              value={settings.theme}
              onChange={async (e) => {
                await api.updateSettings({ theme: e.target.value as ThemePreference });
                await onRefresh();
              }}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="system">{t.settings.themeSystem}</option>
              <option value="light">{t.settings.themeLight}</option>
              <option value="dark">{t.settings.themeDark}</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              {t.settings.textScale}
            </label>
            <select
              value={settings.textScale}
              onChange={async (e) => {
                await api.updateSettings({ textScale: e.target.value as TextScale });
                await onRefresh();
              }}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="normal">{t.settings.scaleNormal}</option>
              <option value="large">{t.settings.scaleLarge}</option>
              <option value="xl">{t.settings.scaleXl}</option>
            </select>
          </div>
        </div>

        <div className="flex flex-col gap-2 border-t border-slate-200 pt-3 sm:flex-row sm:items-end dark:border-slate-800">
          <div className="min-w-0 flex-1">
            <label className="mb-1 block text-xs font-medium text-slate-500">
              {t.settings.celebrationStyle}
            </label>
            <select
              data-testid="celebration-style-select"
              value={celebrationStyle}
              onChange={(e) => onChangeCelebrationStyle(e.target.value as CelebrationStyle)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="portal">{t.settings.celebrationPortal}</option>
              <option value="rings">{t.settings.celebrationRings}</option>
              <option value="off">{t.settings.celebrationOff}</option>
            </select>
          </div>
          <button
            type="button"
            data-testid="celebration-preview-btn"
            disabled={celebrationStyle === 'off'}
            onClick={onPreviewCelebration}
            className="btn-accent inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-45"
          >
            <Sparkles className="h-4 w-4" />
            <span>{t.settings.celebrationPreview}</span>
          </button>
        </div>

        {/* Technical Color Studio */}
        <div className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-accent" />
            <h3 className="text-sm font-semibold">{t.settings.colorsTitle}</h3>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              { name: 'Cobalt Precision', p: '#2563eb', d: '#06b6d4', s: '#0b1120' },
              { name: 'Cyan Telemetry', p: '#0891b2', d: '#f59e0b', s: '#09111a' },
              { name: 'Emerald Matrix', p: '#10b981', d: '#38bdf8', s: '#071411' },
              { name: 'Amber Radar', p: '#ea580c', d: '#38bdf8', s: '#130d0a' },
              { name: 'Violet Synth', p: '#7c3aed', d: '#22d3ee', s: '#0e0b1a' },
            ].map((preset) => (
              <button
                key={preset.name}
                type="button"
                onClick={async () => {
                  setPrimaryColor(preset.p);
                  setDetailColor(preset.d);
                  setSurfaceColor(preset.s);
                  await api.updateSettings({
                    uiPrimaryColor: preset.p,
                    uiDetailColor: preset.d,
                    uiSurfaceColor: preset.s,
                  });
                  await onRefresh();
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-medium hover:border-accent dark:border-slate-700"
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: preset.p }} />
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: preset.d }} />
                <span>{preset.name}</span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold dark:border-slate-700">
              <span>{t.settings.primaryColor}</span>
              <input
                type="color"
                value={primaryColor}
                onChange={(e) => setPrimaryColor(e.target.value)}
                className="h-7 w-10 cursor-pointer rounded border-0 bg-transparent"
              />
            </label>
            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold dark:border-slate-700">
              <span>{t.settings.detailColor}</span>
              <input
                type="color"
                value={detailColor}
                onChange={(e) => setDetailColor(e.target.value)}
                className="h-7 w-10 cursor-pointer rounded border-0 bg-transparent"
              />
            </label>
            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold dark:border-slate-700">
              <span>{t.settings.surfaceColor}</span>
              <input
                type="color"
                value={surfaceColor}
                onChange={(e) => setSurfaceColor(e.target.value)}
                className="h-7 w-10 cursor-pointer rounded border-0 bg-transparent"
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={async () => {
                await api.updateSettings({
                  uiPrimaryColor: primaryColor,
                  uiDetailColor: detailColor,
                  uiSurfaceColor: surfaceColor,
                });
                await onRefresh();
              }}
              className="btn-accent rounded-xl px-4 py-2 text-xs font-semibold"
            >
              {t.app.save}
            </button>
            <button
              type="button"
              onClick={async () => {
                setPrimaryColor('#2563eb');
                setDetailColor('#06b6d4');
                setSurfaceColor('#0b1120');
                await api.updateSettings({
                  uiPrimaryColor: '#2563eb',
                  uiDetailColor: '#06b6d4',
                  uiSurfaceColor: '#0b1120',
                });
                await onRefresh();
              }}
              className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium dark:border-slate-700"
            >
              {t.settings.resetColors}
            </button>
          </div>
        </div>
      </section>

      {/* Size Minutes */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="font-semibold">{t.settings.sizesTitle}</h2>
        <div className="grid grid-cols-5 gap-2">
          {(['XS', 'S', 'M', 'L', 'XL'] as const).map((sz) => (
            <label key={sz} className="text-xs font-semibold">
              {sz}
              <input
                type="number"
                min={1}
                value={sizes[sz]}
                onChange={(e) =>
                  setSizes((prev) => ({
                    ...prev,
                    [sz]: Number.parseInt(e.target.value, 10) || 15,
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </label>
          ))}
        </div>
        <button
          type="button"
          onClick={handleSaveSizes}
          className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white dark:bg-blue-600"
        >
          {t.app.save}
        </button>
      </section>

      {/* Sprint Templates */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="font-semibold">{t.settings.templatesTitle}</h2>
        <div className="space-y-1.5 text-sm">
          {templates.map((tpl) => (
            <div
              key={tpl.id}
              className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 dark:bg-slate-800"
            >
              <span>
                <strong>{tpl.name}</strong> ({Math.round((tpl.budgetMinutes / 60) * 10) / 10}h /{' '}
                {tpl.bufferMinutes}m {t.sprint.buffer})
              </span>
              <button
                type="button"
                onClick={async () => {
                  await api.deleteSprintTemplate(tpl.id);
                  await onRefresh();
                }}
                className="text-xs text-rose-600"
              >
                {t.app.delete}
              </button>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={newTplName}
            onChange={(e) => setNewTplName(e.target.value)}
            placeholder={t.settings.templateNamePlaceholder}
            className="min-w-[140px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            type="number"
            step="0.5"
            value={newTplHours}
            onChange={(e) => setNewTplHours(e.target.value)}
            className="w-20 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            type="number"
            value={newTplBuf}
            onChange={(e) => setNewTplBuf(e.target.value)}
            className="w-20 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800"
          />
          <button
            type="button"
            onClick={async () => {
              if (!newTplName.trim()) return;
              await api.createSprintTemplate({
                name: newTplName.trim(),
                durationDays: 7,
                budgetMinutes: Math.round((Number.parseFloat(newTplHours) || 6) * 60),
                bufferMinutes: Number.parseInt(newTplBuf, 10) || 60,
                ritualTemplateIds: [],
                isDefault: false,
              });
              setNewTplName('');
              await onRefresh();
            }}
            className="rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white"
          >
            {t.app.create}
          </button>
        </div>
      </section>

      {/* Google Ecosystem & Gemini */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-indigo-500" />
          <h2 className="font-semibold">{t.settings.googleTitle}</h2>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              {t.settings.geminiKey}{' '}
              {settings.hasGeminiApiKey && `(${settings.geminiApiKeyMasked})`}
            </label>
            <input
              type="password"
              value={geminiKeyInput}
              onChange={(e) => setGeminiKeyInput(e.target.value)}
              placeholder={settings.hasGeminiApiKey ? '••••••••' : 'AIza...'}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              {t.settings.geminiModel}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
                placeholder="gemini-3.8-flash"
                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-800"
              />
              <button
                type="button"
                disabled={loadingGeminiModels}
                onClick={handleLoadGeminiModels}
                className="shrink-0 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium hover:border-accent disabled:opacity-50 dark:border-slate-700"
              >
                {loadingGeminiModels ? t.settings.loadingGeminiModels : t.settings.loadGeminiModels}
              </button>
            </div>
            <div className="mt-1.5 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {(availableGeminiModels.length > 0
                ? availableGeminiModels.slice(0, 12)
                : RECOMMENDED_GEMINI_MODELS.map((id) => ({ id, displayName: id }))
              ).map((m) => {
                const active =
                  geminiModel.trim().replace(/^models\//i, '').trim() === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    title={m.displayName}
                    onClick={() => setGeminiModel(m.id)}
                    className={`rounded-lg px-2 py-0.5 font-mono text-[11px] transition ${
                      active
                        ? 'btn-accent font-semibold'
                        : 'border border-slate-200 bg-slate-50 text-slate-600 hover:border-accent dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {m.id}
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-[11px] text-slate-500">{t.settings.geminiModelHint}</p>
            {geminiModelsMsg && (
              <p className="mt-0.5 break-words text-[11px] font-medium text-accent">
                {geminiModelsMsg}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSaveGemini}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
          >
            {t.app.save}
          </button>
          <button
            type="button"
            onClick={handleTestGemini}
            className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium dark:border-slate-700"
          >
            {t.settings.testGemini}
          </button>
          {geminiStatus && (
            <span className="max-w-full break-words text-xs font-medium">{geminiStatus}</span>
          )}
        </div>

        {/* .ics Subscription Feed */}
        <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
            {t.settings.icsFeedTitle}
          </h3>
          <p className="mb-2 text-xs text-slate-500">{t.settings.icsFeedHint}</p>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              readOnly
              value={icsFeedUrl}
              className="min-w-[200px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-mono dark:border-slate-700 dark:bg-slate-800"
            />
            <button
              type="button"
              onClick={() => copyText('ics', icsFeedUrl)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium dark:border-slate-700"
            >
              {copiedId === 'ics' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedId === 'ics' ? t.settings.copied : t.settings.copyUrl}</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await api.updateSettings({ regenerateCalendarFeedToken: true });
                await onRefresh();
              }}
              className="rounded-xl border border-slate-200 p-2 text-slate-500 dark:border-slate-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Google Calendar Auto-Push-Sync & OAuth2 */}
        <div className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
              {t.settings.googleOAuthTitle}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">{t.settings.googleOAuthSubtitle}</p>
          </div>

          {justConnected && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
              <span>{t.settings.googleConnectedBanner}</span>
              <button
                type="button"
                onClick={() => setJustConnected(false)}
                className="text-xs underline"
              >
                OK
              </button>
            </div>
          )}

          {/* Redirect URI + Raw IP notice */}
          <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/60">
            <span className="block font-semibold text-slate-600 dark:text-slate-300">
              {t.settings.googleRedirectUriLabel}
            </span>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                readOnly
                value={googleRedirectUri}
                className="font-mono min-w-[200px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <button
                type="button"
                onClick={() => copyText('redirect', googleRedirectUri)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-900"
              >
                {copiedId === 'redirect' ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedId === 'redirect' ? t.settings.copied : t.settings.copyUrl}</span>
              </button>
            </div>
            {isRawIpHost && (
              <p className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                {t.settings.googleIpWarning}
              </p>
            )}

            <details className="pt-1 text-slate-600 dark:text-slate-300">
              <summary className="font-semibold text-accent hover:underline">
                {t.settings.googleSetupGuideToggle}
              </summary>
              {lang === 'en' ? (
                <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs leading-relaxed">
                  <li>
                    In Google Cloud Console create a project, enable <strong>Google Calendar API</strong>{' '}
                    (and optionally <strong>Google Tasks API</strong>).
                  </li>
                  <li>
                    Configure the OAuth Consent Screen (External, Testing mode) and add your Gmail address
                    under Test Users. <em>(Note: Testing mode tokens expire after ~7 days; set status to Production or reconnect when notified.)</em>
                  </li>
                  <li>
                    Create <strong>OAuth Client ID (Web application)</strong> and paste the Redirect URI above
                    (via <code>tailscale serve --bg 8080</code> HTTPS or a one-time SSH tunnel{' '}
                    <code>ssh -L 8080:127.0.0.1:8080 root@unraid</code> using{' '}
                    <code>http://localhost:8080</code>).
                  </li>
                  <li>Save Client ID &amp; Client Secret below and click <strong>Connect Google</strong>.</li>
                  <li>
                    Once connected, outbound Auto-Push-Sync creates the <strong>&quot;Solo Sprints&quot;</strong>{' '}
                    calendar and works in LAN/Tailnet with zero inbound ports or reverse proxy.
                  </li>
                </ol>
              ) : (
                <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs leading-relaxed">
                  <li>
                    In der Google Cloud Console ein Projekt anlegen und die <strong>Google Calendar API</strong>{' '}
                    (sowie optional die <strong>Google Tasks API</strong>) aktivieren.
                  </li>
                  <li>
                    OAuth-Zustimmungsbildschirm (Extern, Testmodus) einrichten und die eigene Gmail-Adresse
                    als Testnutzer eintragen.{' '}
                    <em>(Hinweis: Im Testmodus laufen Refresh-Tokens nach ca. 7 Tagen ab – ggf. neu verbinden oder auf „In Produktion“ stellen.)</em>
                  </li>
                  <li>
                    Unter Anmeldedaten eine <strong>OAuth-Client-ID (Webanwendung)</strong> erstellen und die
                    obige Weiterleitungs-URI eintragen: entweder per Tailscale HTTPS (
                    <code>tailscale serve --bg 8080</code> → <code>https://&lt;unraid&gt;.&lt;tailnet&gt;.ts.net</code>)
                    oder einmalig per SSH-Tunnel (<code>ssh -L 8080:127.0.0.1:8080 root@unraid</code> über{' '}
                    <code>http://localhost:8080</code>).
                  </li>
                  <li>
                    Client ID &amp; Secret hier speichern und auf <strong>Mit Google verbinden</strong> klicken.
                  </li>
                  <li>
                    Danach arbeitet der Auto-Push-Sync rein ausgehend in den eigenen Kalender{' '}
                    <strong>„Solo Sprints“</strong> – komplett ohne Reverse Proxy oder Portfreigabe.
                  </li>
                </ol>
              )}
            </details>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={googleClientId}
              onChange={(e) => setGoogleClientId(e.target.value)}
              placeholder={
                settings.googleClientIdMasked || 'Google OAuth Client ID'
              }
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <input
              type="password"
              value={googleClientSecret}
              onChange={(e) => setGoogleClientSecret(e.target.value)}
              placeholder="Google OAuth Client Secret"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSaveGoogleOAuth}
              className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium dark:border-slate-700"
            >
              {t.app.save}
            </button>
            {settings.googleConnectedEmail ? (
              <>
                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  ✓ {settings.googleConnectedEmail}
                </span>
                <button
                  type="button"
                  disabled={syncingGoogle}
                  onClick={handleManualGoogleSync}
                  className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingGoogle ? 'animate-spin' : ''}`} />
                  <span>{syncingGoogle ? t.settings.googleSyncing : t.settings.googleSyncNow}</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setSyncResultMsg(null);
                    setOauthErrorMsg(null);
                    await api.disconnectGoogle();
                    await onRefresh();
                  }}
                  className="rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  {t.settings.disconnectGoogle}
                </button>
              </>
            ) : (
              settings.hasGoogleOAuthConfig && (
                <button
                  type="button"
                  onClick={handleConnectGoogle}
                  className="btn-accent rounded-xl px-3 py-1.5 text-xs font-semibold"
                >
                  {t.settings.connectGoogle}
                </button>
              )
            )}
          </div>

          {settings.googleConnectedEmail && (
            <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/40">
              <div className="font-mono-tech flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1">
                  <CalendarCheck className="h-3.5 w-3.5 text-detail" />
                  <strong>{t.settings.googleCalendarLabel}:</strong>{' '}
                  {settings.googleCalendarName || 'Solo Sprints'}
                </span>
                <span>
                  <strong>{t.settings.googleSyncedEvents}:</strong> {settings.googleSyncedEventCount}
                </span>
                <span>
                  <strong>{t.settings.googleLastSync}:</strong>{' '}
                  {settings.googleLastSyncAt
                    ? new Date(settings.googleLastSyncAt).toLocaleString()
                    : '—'}
                </span>
              </div>

              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={settings.googleCalendarAutoSync}
                    onChange={async (e) => {
                      await api.updateSettings({ googleCalendarAutoSync: e.target.checked });
                      await onRefresh();
                    }}
                  />
                  <span>{t.settings.googleAutoSync}</span>
                </label>

                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={settings.googleSyncIncludeTasks}
                    onChange={async (e) => {
                      await api.updateSettings({ googleSyncIncludeTasks: e.target.checked });
                      await onRefresh();
                    }}
                  />
                  <span>{t.settings.googleSyncIncludeTasks}</span>
                </label>
              </div>
            </div>
          )}

          {syncResultMsg && (
            <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">
              {syncResultMsg}
            </p>
          )}

          {(oauthErrorMsg || settings.googleLastSyncError) && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
              {oauthErrorMsg || settings.googleLastSyncError}
            </p>
          )}
        </div>
      </section>

      {/* MCP Server Integration */}
      <section
        data-testid="mcp-settings-section"
        className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Plug className="h-5 w-5 text-accent" />
            <h2 className="font-semibold">{t.settings.mcpTitle}</h2>
          </div>
          <button
            type="button"
            data-testid="mcp-test-btn"
            disabled={testingMcp}
            onClick={handleTestMcp}
            className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${testingMcp ? 'animate-spin' : ''}`} />
            <span>{testingMcp ? t.settings.mcpTesting : t.settings.mcpTestBtn}</span>
          </button>
        </div>

        <p className="text-xs text-slate-500">{t.settings.mcpSubtitle}</p>

        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-slate-500">
            {t.settings.mcpEndpointLabel}
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              readOnly
              value={mcpUrl}
              className="min-w-[200px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <button
              type="button"
              onClick={() => copyText('mcp-url', mcpUrl)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium dark:border-slate-700"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>{copiedId === 'mcp-url' ? t.settings.copied : 'URL'}</span>
            </button>
          </div>
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-slate-500">
            {t.settings.apiToken}
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              readOnly
              value={settings.apiToken}
              className="min-w-[200px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <button
              type="button"
              onClick={() => copyText('mcp-token', settings.apiToken)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium dark:border-slate-700"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>{copiedId === 'mcp-token' ? t.settings.copied : 'Token'}</span>
            </button>
            <button
              type="button"
              onClick={handleRegenerateApiToken}
              className="inline-flex items-center gap-1 rounded-xl border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-600 dark:border-rose-900"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{t.settings.mcpRegenerateToken}</span>
            </button>
          </div>
        </div>

        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                data-testid="mcp-tab-http"
                onClick={() => setMcpConfigTab('http')}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  mcpConfigTab === 'http'
                    ? 'bg-slate-900 text-white dark:bg-blue-600'
                    : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                {t.settings.mcpConfigHttp}
              </button>
              <button
                type="button"
                data-testid="mcp-tab-stdio"
                onClick={() => setMcpConfigTab('stdio')}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  mcpConfigTab === 'stdio'
                    ? 'bg-slate-900 text-white dark:bg-blue-600'
                    : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                {t.settings.mcpConfigStdio}
              </button>
            </div>
            <button
              type="button"
              onClick={() =>
                copyText(
                  'mcp-cfg',
                  mcpConfigTab === 'http' ? mcpHttpConfigJson : mcpStdioConfigJson
                )
              }
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium dark:border-slate-700 dark:bg-slate-900"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>{copiedId === 'mcp-cfg' ? t.settings.copied : t.settings.mcpCopyConfig}</span>
            </button>
          </div>
          <pre
            data-testid="mcp-config-pre"
            className="max-h-48 overflow-x-auto rounded-lg bg-slate-950 p-2.5 font-mono text-[11px] leading-relaxed text-slate-100"
          >
            {mcpConfigTab === 'http' ? mcpHttpConfigJson : mcpStdioConfigJson}
          </pre>
          <p className="text-[11px] text-slate-500">{t.settings.mcpToolsHint}</p>
        </div>

        {mcpTestMsg && (
          <p
            data-testid="mcp-test-result"
            className={`rounded-xl border px-3 py-2 text-xs font-medium ${
              mcpTestMsg.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
                : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200'
            }`}
          >
            {mcpTestMsg.text}
          </p>
        )}
      </section>

      {/* iPhone Shortcuts Quick Capture */}
      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="font-semibold">{t.settings.shortcutsTitle}</h2>
        <p className="text-xs text-slate-500">
          POST <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">{quickCaptureUrl}</code>{' '}
          mit Header <code>Authorization: Bearer {'<Token>'}</code> und Body{' '}
          <code>{'{"title": "..."}'}</code>
        </p>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            readOnly
            value={settings.apiToken}
            className="min-w-[200px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-mono dark:border-slate-700 dark:bg-slate-800"
          />
          <button
            type="button"
            onClick={() => copyText('token', settings.apiToken)}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium dark:border-slate-700"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>{copiedId === 'token' ? t.settings.copied : 'Token'}</span>
          </button>
        </div>
      </section>

      {/* Data, Export / Import & Demo */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <Database className="h-5 w-5 text-slate-600 dark:text-slate-300" />
          <h2 className="font-semibold">{t.settings.dataTitle}</h2>
        </div>

        <div className="flex flex-wrap gap-2">
          <a
            href="/api/v1/export"
            download
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white dark:bg-blue-600"
          >
            <Download className="h-4 w-4" />
            <span>{t.settings.exportJson}</span>
          </a>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold dark:border-slate-700">
            <Upload className="h-4 w-4" />
            <span>{t.settings.importJson}</span>
            <input type="file" accept="application/json" onChange={handleImportFile} className="hidden" />
          </label>

          <button
            type="button"
            onClick={async () => {
              await api.seedDemo();
              await onRefresh();
            }}
            className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-200"
          >
            {t.settings.loadDemo}
          </button>

          <button
            type="button"
            onClick={async () => {
              await api.resetWorkspace();
              await onRefresh();
            }}
            className="rounded-xl border border-rose-200 px-3.5 py-2 text-xs font-semibold text-rose-600 dark:border-rose-900"
          >
            {t.settings.resetWorkspace}
          </button>
        </div>

        {dryRunResult && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-700 dark:bg-slate-800">
            {dryRunResult.valid ? (
              <div className="space-y-2">
                <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                  Dry-Run OK: {dryRunResult.counts.projects} Projekte,{' '}
                  {dryRunResult.counts.workItems} Tasks, {dryRunResult.counts.sprints} Sprints
                </p>
                <button
                  type="button"
                  onClick={handleApplyImport}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white"
                >
                  {t.settings.importConfirm}
                </button>
              </div>
            ) : (
              <p className="text-rose-600">{dryRunResult.errors.join(', ')}</p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
