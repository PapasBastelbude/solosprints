import { useEffect, useState } from 'react';
import { Bell, Check, Minimize2, Pause, Play, Trash2 } from 'lucide-react';
import type { FocusSessionDetail } from '@solo-sprints/shared';
import { formatDurationHms, useFocusTimer } from '../hooks/useFocusTimer.js';
import { useI18n } from '../i18n/index.js';

interface Props {
  session: FocusSessionDetail | null;
  open: boolean;
  bgColor: string;
  onChangeBgColor: (hex: string) => void;
  onCloseView: () => void;
  onPause: () => void;
  onResume: () => void;
  onFinish: () => void;
  onDiscard: () => void;
}

const PRESET_COLORS = ['#000000', '#0f172a', '#14532d', '#1e1b4b', '#3b0764', '#f8fafc'];

function isLightHex(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6;
}

export function FocusOverlay({
  session,
  open,
  bgColor,
  onChangeBgColor,
  onCloseView,
  onPause,
  onResume,
  onFinish,
  onDiscard,
}: Props) {
  const { t } = useI18n();
  const elapsedSeconds = useFocusTimer(session);
  const [finishing, setFinishing] = useState(false);

  // Request screen wake lock while overlay is open & running
  useEffect(() => {
    if (!open || !session || session.status !== 'running') return;
    let wakeLock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (nav.wakeLock) {
      nav.wakeLock
        .request('screen')
        .then((wl) => {
          wakeLock = wl;
        })
        .catch(() => undefined);
    }
    return () => {
      wakeLock?.release().catch(() => undefined);
    };
  }, [open, session?.status]);

  if (!open || !session) return null;

  const light = isLightHex(bgColor);
  const fgText = light ? 'text-slate-900' : 'text-white';
  const mutedText = light ? 'text-slate-600' : 'text-white/70';
  const subtleBtn = light
    ? 'bg-slate-900/10 text-slate-900 hover:bg-slate-900/20'
    : 'bg-white/15 text-white hover:bg-white/25';

  const budgetSeconds = session.budgetMinutes ? session.budgetMinutes * 60 : null;
  const budgetReached = budgetSeconds !== null && elapsedSeconds >= budgetSeconds;

  const handleFinishClick = async () => {
    if (finishing) return;
    setFinishing(true);
    try {
      await onFinish();
    } finally {
      setFinishing(false);
    }
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex h-[100dvh] flex-col justify-between p-5 pt-[calc(1.25rem+var(--safe-top))] pb-[calc(1.5rem+var(--safe-bottom))] transition-colors ${fgText}`}
      style={{ backgroundColor: bgColor }}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onCloseView}
          className={`inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium ${subtleBtn}`}
        >
          <Minimize2 className="h-4 w-4" />
          <span>{t.app.close}</span>
        </button>

        {/* Custom Background Color Picker */}
        <div className="flex items-center gap-1.5">
          {PRESET_COLORS.map((hex) => (
            <button
              key={hex}
              type="button"
              onClick={() => onChangeBgColor(hex)}
              aria-label={`Color ${hex}`}
              className={`h-6 w-6 rounded-full border-2 ${
                bgColor.toLowerCase() === hex ? 'border-blue-400 scale-110' : 'border-white/30'
              }`}
              style={{ backgroundColor: hex }}
            />
          ))}
          <input
            type="color"
            value={bgColor}
            onChange={(e) => onChangeBgColor(e.target.value)}
            aria-label={t.focus.bgColor}
            className="h-7 w-7 cursor-pointer rounded-full border-0 bg-transparent p-0"
          />
        </div>
      </div>

      {/* Center Focus Display */}
      <div className="mx-auto flex max-w-xl flex-col items-center text-center">
        {session.projectName && (
          <span className={`mb-2 text-sm font-medium uppercase tracking-wider ${mutedText}`}>
            {session.projectName}
          </span>
        )}
        <h1 className="mb-6 text-2xl font-bold leading-tight sm:text-3xl">
          {session.workItemTitle}
        </h1>

        <div className="tabular-nums text-6xl font-bold tracking-tight sm:text-7xl">
          {formatDurationHms(elapsedSeconds)}
        </div>

        <p className={`mt-3 text-sm font-medium ${mutedText}`}>
          {session.status === 'paused' ? t.today.paused : t.today.running}
        </p>

        {budgetReached && (
          <div className="mt-5 inline-flex items-center gap-2 rounded-2xl bg-amber-500/20 px-4 py-2.5 text-sm font-semibold text-amber-300 ring-1 ring-amber-400/40">
            <Bell className="h-4 w-4" />
            <span>{t.focus.budgetReached}</span>
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="mx-auto flex w-full max-w-md flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          {session.status === 'running' ? (
            <button
              type="button"
              onClick={onPause}
              className={`flex items-center justify-center gap-2 whitespace-nowrap rounded-2xl px-3 py-4 text-sm font-semibold sm:text-base ${subtleBtn}`}
            >
              <Pause className="h-5 w-5 shrink-0" />
              <span>{t.focus.pause}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onResume}
              className="flex items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-blue-600 px-3 py-4 text-sm font-semibold text-white hover:bg-blue-700 sm:text-base"
            >
              <Play className="h-5 w-5 shrink-0" />
              <span>{t.focus.resume}</span>
            </button>
          )}

          <button
            type="button"
            disabled={finishing}
            onClick={handleFinishClick}
            className="flex items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-emerald-600 px-3 py-4 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 sm:text-base"
          >
            <Check className="h-5 w-5 shrink-0" />
            <span>{t.focus.finish}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onDiscard}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-medium opacity-80 hover:opacity-100 ${mutedText}`}
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>{t.focus.discard}</span>
        </button>
      </div>
    </div>
  );
}
