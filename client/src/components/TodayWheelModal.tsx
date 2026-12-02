import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarCheck,
  CheckCircle2,
  Dices,
  ExternalLink,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { RitualOccurrence } from '@solo-sprints/shared';
import { useI18n } from '../i18n/index.js';

export type WheelCandidate =
  | {
      key: string;
      kind: 'task';
      title: string;
      subtitle?: string;
      badgeColor?: string;
      workItemId: string;
    }
  | {
      key: string;
      kind: 'ritual';
      title: string;
      subtitle?: string;
      occurrence: RitualOccurrence;
    }
  | {
      key: string;
      kind: 'sidequest';
      title: string;
      subtitle?: string;
      sidequestId: string;
    };

interface Props {
  open: boolean;
  candidates: WheelCandidate[];
  onClose: () => void;
  onStartFocus: (workItemId: string) => void;
  onOpenDetail: (workItemId: string) => void;
  onStartRitual: (occ: RitualOccurrence) => void;
  onToggleSidequest: (id: string) => void;
}

const WHEEL_COLORS = [
  '#2563eb',
  '#0d9488',
  '#d97706',
  '#e11d48',
  '#7c3aed',
  '#0284c7',
  '#16a34a',
  '#ea580c',
  '#db2777',
  '#4f46e5',
];

function cryptoRandomFloat(): number {
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const arr = new Uint32Array(1);
    window.crypto.getRandomValues(arr);
    return arr[0]! / 4294967296;
  }
  return Math.random();
}

function cryptoRandomInt(maxExclusive: number): number {
  return Math.min(maxExclusive - 1, Math.floor(cryptoRandomFloat() * maxExclusive));
}

function polarToCartesian(cx: number, cy: number, radius: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad),
  };
}

function buildWedgePath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`;
}

function truncateLabel(label: string, totalSlices: number): string {
  const maxLen = totalSlices <= 4 ? 22 : totalSlices <= 8 ? 17 : totalSlices <= 12 ? 14 : 11;
  if (label.length <= maxLen) return label;
  return `${label.slice(0, maxLen - 1)}…`;
}

function getSliceColor(index: number, total: number): string {
  const colorIdx =
    index === total - 1 && total > 1 && total % WHEEL_COLORS.length === 1
      ? (index + 2) % WHEEL_COLORS.length
      : index % WHEEL_COLORS.length;
  return WHEEL_COLORS[colorIdx]!;
}

export function TodayWheelModal({
  open,
  candidates,
  onClose,
  onStartFocus,
  onOpenDetail,
  onStartRitual,
  onToggleSidequest,
}: Props) {
  const { t } = useI18n();
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [spinDurationMs, setSpinDurationMs] = useState(4000);
  const [spinning, setSpinning] = useState(false);
  const [winnerKey, setWinnerKey] = useState<string | null>(null);
  const spinTimerRef = useRef<number | null>(null);
  const wasOpenRef = useRef(false);

  const clearSpinTimer = () => {
    if (spinTimerRef.current !== null) {
      window.clearTimeout(spinTimerRef.current);
      spinTimerRef.current = null;
    }
  };

  const candidatesSignature = useMemo(
    () => candidates.map((c) => c.key).join('|'),
    [candidates]
  );

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setSelectedKeys(candidates.map((c) => c.key));
      setWinnerKey(null);
      setSpinning(false);
    } else if (!open && wasOpenRef.current) {
      clearSpinTimer();
      setSpinning(false);
    }
    wasOpenRef.current = open;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Keep selectedKeys synchronized only when actual candidate keys change
  useEffect(() => {
    const valid = new Set(candidates.map((c) => c.key));
    setSelectedKeys((prev) => (prev.every((k) => valid.has(k)) ? prev : prev.filter((k) => valid.has(k))));
    setWinnerKey((prev) => (prev && valid.has(prev) ? prev : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidatesSignature]);

  useEffect(() => () => clearSpinTimer(), []);

  const selectedItems = useMemo(() => {
    const selectedSet = new Set(selectedKeys);
    return candidates.filter((c) => selectedSet.has(c.key));
  }, [candidates, selectedKeys]);

  const winner = useMemo(
    () => (winnerKey ? candidates.find((c) => c.key === winnerKey) ?? null : null),
    [candidates, winnerKey]
  );

  const taskCandidates = useMemo(
    () => candidates.filter((c) => c.kind === 'task'),
    [candidates]
  );
  const ritualCandidates = useMemo(
    () => candidates.filter((c) => c.kind === 'ritual'),
    [candidates]
  );
  const sidequestCandidates = useMemo(
    () => candidates.filter((c) => c.kind === 'sidequest'),
    [candidates]
  );

  if (!open) return null;

  const toggleKey = (key: string) => {
    if (spinning) return;
    setWinnerKey(null);
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const selectAllToday = () => {
    if (spinning) return;
    setWinnerKey(null);
    setSelectedKeys(candidates.map((c) => c.key));
  };

  const selectSprintOnly = () => {
    if (spinning) return;
    setWinnerKey(null);
    setSelectedKeys(taskCandidates.map((c) => c.key));
  };

  const clearSelection = () => {
    if (spinning) return;
    setWinnerKey(null);
    setSelectedKeys([]);
  };

  const handleSpin = (pool: WheelCandidate[] = selectedItems) => {
    if (spinning || pool.length === 0) return;

    clearSpinTimer();
    const count = pool.length;
    const winIdx = cryptoRandomInt(count);
    const picked = pool[winIdx]!;

    const sliceAngle = 360 / count;
    const jitter = count > 1 ? (cryptoRandomFloat() - 0.5) * sliceAngle * 0.7 : 0;
    const targetTheta = (winIdx + 0.5) * sliceAngle + jitter;
    const desiredMod = (360 - ((targetTheta % 360) + 360) % 360) % 360;
    const currentMod = ((rotationDeg % 360) + 360) % 360;
    const delta = (desiredMod - currentMod + 360) % 360;
    const extraSpins = (5 + cryptoRandomInt(3)) * 360;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const duration = prefersReducedMotion ? 350 : 4000;

    setWinnerKey(null);
    setSpinDurationMs(duration);
    setSpinning(true);
    setRotationDeg((prev) => prev + extraSpins + delta);

    spinTimerRef.current = window.setTimeout(() => {
      setSpinning(false);
      setWinnerKey(picked.key);
      spinTimerRef.current = null;
    }, duration + 40);
  };

  const handleRemoveWinnerAndClear = () => {
    if (!winner || spinning) return;
    setSelectedKeys((prev) => prev.filter((k) => k !== winner.key));
    setWinnerKey(null);
  };

  const renderGroup = (label: string, items: WheelCandidate[]) => {
    if (items.length === 0) return null;
    return (
      <div className="space-y-1.5">
        <p className="font-mono-tech text-[11px] font-bold uppercase tracking-wider text-slate-400">
          {label} ({items.length})
        </p>
        <div className="space-y-1">
          {items.map((item) => {
            const checked = selectedKeys.includes(item.key);
            return (
              <label
                key={item.key}
                className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-2.5 py-2 text-xs transition ${
                  checked
                    ? 'border-accent bg-slate-50 dark:bg-slate-800/90'
                    : 'border-slate-200/80 bg-white/70 opacity-75 hover:opacity-100 dark:border-slate-800 dark:bg-slate-900/60'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={spinning}
                  onChange={() => toggleKey(item.key)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded accent-blue-600"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {item.kind === 'task' && item.badgeColor && (
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: item.badgeColor }}
                      />
                    )}
                    <span className="truncate font-semibold">{item.title}</span>
                  </div>
                  {item.subtitle && (
                    <p className="truncate text-[11px] text-slate-500">{item.subtitle}</p>
                  )}
                </div>
              </label>
            );
          })}
        </div>
      </div>
    );
  };

  const sliceAngle = selectedItems.length > 0 ? 360 / selectedItems.length : 360;
  const labelFontSize =
    selectedItems.length <= 4
      ? 12
      : selectedItems.length <= 8
        ? 11
        : selectedItems.length <= 12
          ? 10
          : 9;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onClick={() => {
        clearSpinTimer();
        onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="tech-card flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <Dices className="h-5 w-5 text-accent" />
              <span>{t.today.wheelTitle}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t.today.wheelSubtitle}</p>
          </div>
          <button
            type="button"
            aria-label={t.app.close}
            onClick={() => {
              clearSpinTimer();
              onClose();
            }}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {candidates.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">
              {t.today.wheelNoItemsToday}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,1fr)_320px]">
              {/* Left: Wheel & Winner Banner */}
              <div className="flex flex-col items-center gap-4">
                <div className="relative flex items-center justify-center pt-3">
                  {/* Fixed 12-o'clock Pointer */}
                  <svg
                    width="34"
                    height="28"
                    viewBox="0 0 34 28"
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 left-1/2 z-10 -translate-x-1/2 drop-shadow-md"
                  >
                    <polygon
                      points="17,27 2,2 32,2"
                      fill="#f59e0b"
                      stroke="#ffffff"
                      strokeWidth="2.5"
                      strokeLinejoin="round"
                    />
                  </svg>

                  {/* Rotating SVG Wheel */}
                  <div className="relative h-[272px] w-[272px] sm:h-[330px] sm:w-[330px]">
                    <svg
                      viewBox="0 0 360 360"
                      className="h-full w-full drop-shadow-xl"
                      style={{
                        transform: `rotate(${rotationDeg}deg)`,
                        transition: spinning
                          ? `transform ${spinDurationMs}ms cubic-bezier(0.12, 0.88, 0.18, 1)`
                          : 'none',
                        transformOrigin: '50% 50%',
                      }}
                    >
                      {selectedItems.length === 0 ? (
                        <circle
                          cx="180"
                          cy="180"
                          r="156"
                          fill="#1e293b"
                          stroke="#475569"
                          strokeWidth="3"
                        />
                      ) : selectedItems.length === 1 ? (
                        <g>
                          <circle
                            cx="180"
                            cy="180"
                            r="156"
                            fill={WHEEL_COLORS[0]}
                            stroke="#ffffff"
                            strokeWidth="2.5"
                          />
                          <text
                            x="180"
                            y="95"
                            fill="#ffffff"
                            fontSize="13"
                            fontWeight="700"
                            textAnchor="middle"
                            dominantBaseline="central"
                          >
                            {truncateLabel(selectedItems[0]!.title, 1)}
                          </text>
                        </g>
                      ) : (
                        selectedItems.map((item, idx) => {
                          const startDeg = idx * sliceAngle;
                          const endDeg = (idx + 1) * sliceAngle;
                          const midDeg = (idx + 0.5) * sliceAngle;
                          const fill = getSliceColor(idx, selectedItems.length);
                          return (
                            <g key={item.key}>
                              <path
                                d={buildWedgePath(180, 180, 156, startDeg, endDeg)}
                                fill={fill}
                                stroke="#ffffff"
                                strokeWidth="2"
                              />
                              <g transform={`translate(180 180) rotate(${midDeg - 90})`}>
                                <text
                                  x="96"
                                  y="0"
                                  fill="#ffffff"
                                  fontSize={labelFontSize}
                                  fontWeight="700"
                                  textAnchor="middle"
                                  dominantBaseline="central"
                                >
                                  {truncateLabel(item.title, selectedItems.length)}
                                </text>
                              </g>
                            </g>
                          );
                        })
                      )}

                      {/* Outer ring accent */}
                      <circle
                        cx="180"
                        cy="180"
                        r="156"
                        fill="none"
                        stroke="rgba(255,255,255,0.28)"
                        strokeWidth="4"
                      />
                    </svg>

                    {/* Clickable Center Spin Hub */}
                    <button
                      type="button"
                      disabled={spinning || selectedItems.length === 0}
                      onClick={() => handleSpin()}
                      aria-label={spinning ? t.today.wheelSpinning : t.today.wheelSpin}
                      className="btn-accent absolute top-1/2 left-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-4 border-white shadow-lg disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Dices className={`h-5 w-5 ${spinning ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                {/* Primary Spin Action + Hint */}
                <div className="flex w-full max-w-sm flex-col items-center gap-2">
                  <button
                    type="button"
                    disabled={spinning || selectedItems.length === 0}
                    onClick={() => handleSpin()}
                    className="btn-accent inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold shadow disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Dices className="h-4 w-4" />
                    <span>{spinning ? t.today.wheelSpinning : t.today.wheelSpin}</span>
                  </button>

                  {selectedItems.length === 0 && (
                    <p className="text-center text-xs font-medium text-amber-600 dark:text-amber-400">
                      {t.today.wheelMinSelection}
                    </p>
                  )}
                </div>

                {/* Result Card */}
                {winner && !spinning && (
                  <div
                    className="w-full max-w-md space-y-3 rounded-2xl border p-4 shadow-md"
                    style={{
                      borderColor: 'var(--ui-primary)',
                      background:
                        'color-mix(in srgb, var(--ui-primary) 10%, transparent)',
                    }}
                  >
                    <div>
                      <div className="flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 text-accent" />
                        <span className="font-mono-tech text-[11px] font-bold uppercase tracking-wider text-accent">
                          {t.today.wheelResultLabel} ·{' '}
                          {winner.kind === 'task'
                            ? t.today.wheelGroupTasks
                            : winner.kind === 'ritual'
                              ? t.today.wheelGroupRituals
                              : t.today.wheelGroupSidequests}
                        </span>
                      </div>
                      <h3 className="mt-1 text-base font-bold">{winner.title}</h3>
                      {winner.subtitle && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {winner.subtitle}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {winner.kind === 'task' && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onStartFocus(winner.workItemId);
                            }}
                            className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                            <span>{t.today.startFocus}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenDetail(winner.workItemId);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold hover:border-accent dark:border-slate-700 dark:bg-slate-800"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            <span>{t.today.wheelOpenDetails}</span>
                          </button>
                        </>
                      )}

                      {winner.kind === 'ritual' && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onStartRitual(winner.occurrence);
                          }}
                          className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
                        >
                          <CalendarCheck className="h-3.5 w-3.5" />
                          <span>{t.today.startRitual}</span>
                        </button>
                      )}

                      {winner.kind === 'sidequest' && (
                        <button
                          type="button"
                          onClick={() => {
                            onToggleSidequest(winner.sidequestId);
                            onClose();
                          }}
                          className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>{t.today.wheelCompleteSidequest}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleSpin()}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold hover:border-accent dark:border-slate-700 dark:bg-slate-800"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{t.today.wheelSpinAgain}</span>
                      </button>

                      {selectedItems.length > 1 && (
                        <button
                          type="button"
                          onClick={handleRemoveWinnerAndClear}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:border-rose-400 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>{t.today.wheelRemoveFromWheel}</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Right: Candidate Presets & Individual Checkboxes */}
              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-tech text-xs font-bold text-slate-600 dark:text-slate-300">
                    {selectedItems.length}/{candidates.length} {t.today.wheelSelectedCount}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={spinning}
                    onClick={selectAllToday}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      selectedItems.length === candidates.length
                        ? 'pill-accent'
                        : 'border border-slate-200 bg-white text-slate-700 hover:border-accent dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {t.today.wheelAllToday}
                  </button>

                  {taskCandidates.length > 0 && (
                    <button
                      type="button"
                      disabled={spinning}
                      onClick={selectSprintOnly}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:border-accent dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {t.today.wheelSprintOnly}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={spinning || selectedItems.length === 0}
                    onClick={clearSelection}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 transition hover:border-rose-400 hover:text-rose-600 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    {t.today.wheelClearSelection}
                  </button>
                </div>

                <div className="max-h-72 space-y-3 overflow-y-auto pr-1 md:max-h-[400px]">
                  {renderGroup(t.today.wheelGroupTasks, taskCandidates)}
                  {renderGroup(t.today.wheelGroupRituals, ritualCandidates)}
                  {renderGroup(t.today.wheelGroupSidequests, sidequestCandidates)}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
