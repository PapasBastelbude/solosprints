import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useI18n } from '../i18n/index.js';

export type CelebrationStyle = 'portal' | 'rings' | 'off';

export const CELEBRATION_STYLE_STORAGE_KEY = 'solo_sprints_celebration_style';

export function loadCelebrationStyle(): CelebrationStyle {
  try {
    const raw = window.localStorage.getItem(CELEBRATION_STYLE_STORAGE_KEY);
    if (raw === 'rings' || raw === 'off' || raw === 'portal') {
      return raw;
    }
  } catch {
    // Ignore storage access errors
  }
  return 'portal';
}

export function saveCelebrationStyle(style: CelebrationStyle): void {
  try {
    window.localStorage.setItem(CELEBRATION_STYLE_STORAGE_KEY, style);
  } catch {
    // Ignore storage access errors
  }
}

export interface CelebrationEvent {
  id: number;
  kind: 'task' | 'sidequest' | 'ritual';
  title: string;
  isPreview?: boolean;
  milestoneName?: string;
  milestoneCompleted?: number;
  milestoneTotal?: number;
  sprintCompleted?: number;
  sprintTotal?: number;
}

interface Props {
  event: CelebrationEvent | null;
  style?: CelebrationStyle;
  onDone: () => void;
}

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  isStreak: boolean;
  life: number;
  maxLife: number;
}

interface PortalParticle {
  kind: 'streak' | 'ember' | 'shard';
  x: number;
  y: number;
  vx: number;
  vy: number;
  prevX: number;
  prevY: number;
  age: number;
  maxAge: number;
  size: number;
  len: number;
  angle: number;
  vAngle: number;
  gravity: number;
  drag: number;
  seed: number;
  brightness: number;
}

const RINGS = [
  { r: 88, len: 2 * Math.PI * 88, delay: '0ms', gradId: 'celeb-grad-outer' },
  { r: 69, len: 2 * Math.PI * 69, delay: '85ms', gradId: 'celeb-grad-mid' },
  { r: 50, len: 2 * Math.PI * 50, delay: '165ms', gradId: 'celeb-grad-inner' },
] as const;

const PORTAL_SIZE = 440;
const PORTAL_CENTER = PORTAL_SIZE / 2;
const PORTAL_RADIUS = 76;

function randBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - clamped, 3);
}

function buildCelebrationMeta(
  event: CelebrationEvent,
  t: ReturnType<typeof useI18n>['t']
): {
  kindLabel: string;
  displayTitle: string;
  progressText: string | null;
} {
  const kindLabel =
    event.kind === 'sidequest'
      ? t.celebration.sidequestDone
      : event.kind === 'ritual'
        ? t.celebration.ritualDone
        : t.celebration.taskDone;

  const displayTitle = event.isPreview ? t.celebration.previewTitle : event.title;

  let progressText: string | null = null;
  if (
    event.milestoneTotal !== undefined &&
    event.milestoneCompleted !== undefined &&
    event.milestoneTotal > 0
  ) {
    if (event.milestoneCompleted >= event.milestoneTotal) {
      progressText = event.milestoneName
        ? `${t.celebration.milestoneCompleted} · ${event.milestoneName}`
        : t.celebration.milestoneCompleted;
    } else {
      progressText = event.milestoneName
        ? `${t.celebration.milestoneProgress}: ${event.milestoneCompleted}/${event.milestoneTotal} · ${event.milestoneName}`
        : `${t.celebration.milestoneProgress}: ${event.milestoneCompleted}/${event.milestoneTotal}`;
    }
  } else if (
    event.sprintTotal !== undefined &&
    event.sprintCompleted !== undefined &&
    event.sprintTotal > 0
  ) {
    progressText = `${t.celebration.sprintProgress}: ${event.sprintCompleted}/${event.sprintTotal}`;
  }

  return { kindLabel, displayTitle, progressText };
}

function CelebrationPill({
  kindLabel,
  displayTitle,
  progressText,
  variant,
}: {
  kindLabel: string;
  displayTitle: string;
  progressText: string | null;
  variant: 'portal' | 'rings';
}) {
  const borderClass = variant === 'portal' ? 'border-amber-400/25' : 'border-white/15';
  const accentTextClass = variant === 'portal' ? 'text-amber-300' : 'text-emerald-400';
  const spacingClass = variant === 'portal' ? 'mt-1' : 'mt-3';

  return (
    <div
      className={`celebration-label-in ${spacingClass} w-full max-w-[290px] rounded-2xl border ${borderClass} bg-slate-950/92 px-4 py-2.5 text-center text-white shadow-xl backdrop-blur-md`}
    >
      <div
        className={`flex items-center justify-center gap-1.5 text-[11px] font-bold uppercase tracking-wider ${accentTextClass}`}
      >
        <Sparkles className="h-3.5 w-3.5" />
        <span>{kindLabel}</span>
      </div>
      <p className="mt-0.5 line-clamp-2 text-sm font-bold leading-snug text-white">
        {displayTitle}
      </p>
      {progressText && (
        <p className="font-mono-tech mt-0.5 truncate text-[11px] font-medium text-cyan-300">
          {progressText}
        </p>
      )}
    </div>
  );
}

function useCelebrationLifecycle(
  exitDelay: number,
  doneDelay: number,
  onDone: () => void
): boolean {
  const [exiting, setExiting] = useState(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    const exitTimer = window.setTimeout(() => setExiting(true), exitDelay);
    const doneTimer = window.setTimeout(() => onDoneRef.current(), doneDelay);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDoneRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [exitDelay, doneDelay]);

  return exiting;
}

function prefersReducedMotionQuery(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)
  );
}

function drawPortalBackdrop(ctx: CanvasRenderingContext2D, alpha: number): void {
  if (alpha <= 0.005) return;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = alpha;
  const maxR = PORTAL_RADIUS * 1.95;
  const grad = ctx.createRadialGradient(
    PORTAL_CENTER,
    PORTAL_CENTER,
    PORTAL_RADIUS * 0.25,
    PORTAL_CENTER,
    PORTAL_CENTER,
    maxR
  );
  grad.addColorStop(0, 'rgba(9, 12, 22, 0.90)');
  grad.addColorStop(0.54, 'rgba(15, 23, 42, 0.78)');
  grad.addColorStop(0.76, 'rgba(15, 23, 42, 0.36)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(PORTAL_CENTER, PORTAL_CENTER, maxR, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function traceOrganicArc(
  ctx: CanvasRenderingContext2D,
  startAngle: number,
  endAngle: number,
  radius: number,
  elapsed: number,
  wobbleScale: number
): void {
  const span = Math.max(0.02, endAngle - startAngle);
  const steps = Math.max(12, Math.ceil((span / (Math.PI * 2)) * 96));
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const frac = i / steps;
    const angle = startAngle + span * frac;
    const flutter =
      wobbleScale *
      (0.95 * Math.sin(angle * 7 + elapsed * 0.024) +
        0.55 * Math.cos(angle * 13 - elapsed * 0.036));
    const r = radius + flutter * (0.45 + 0.55 * frac);
    const px = PORTAL_CENTER + Math.cos(angle) * r;
    const py = PORTAL_CENTER + Math.sin(angle) * r;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
}

function drawFieryRingArc(
  ctx: CanvasRenderingContext2D,
  startAngle: number,
  endAngle: number,
  radius: number,
  elapsed: number,
  intensity: number,
  wobbleScale: number
): void {
  if (intensity <= 0.01 || endAngle <= startAngle + 0.005) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const layers = [
    { width: 18, color: `rgba(234, 88, 12, ${(0.42 * intensity).toFixed(3)})` },
    { width: 8.5, color: `rgba(251, 146, 60, ${(0.85 * intensity).toFixed(3)})` },
    { width: 3.2, color: `rgba(254, 243, 199, ${(0.96 * intensity).toFixed(3)})` },
  ];

  traceOrganicArc(ctx, startAngle, endAngle, radius, elapsed, wobbleScale);
  for (const layer of layers) {
    ctx.strokeStyle = layer.color;
    ctx.lineWidth = layer.width;
    ctx.stroke();
  }
  ctx.restore();
}

function drawPortalCheckmark(
  ctx: CanvasRenderingContext2D,
  drawProgress: number,
  alpha: number
): void {
  if (alpha <= 0.01 || drawProgress <= 0.01) return;

  const p0 = { x: PORTAL_CENTER - 25, y: PORTAL_CENTER + 2 };
  const p1 = { x: PORTAL_CENTER - 7, y: PORTAL_CENTER + 20 };
  const p2 = { x: PORTAL_CENTER + 27, y: PORTAL_CENTER - 19 };

  const seg1Len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const seg2Len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const totalLen = seg1Len + seg2Len;
  const drawn = totalLen * Math.min(1, drawProgress);

  const tracePath = () => {
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    if (drawn <= seg1Len) {
      const f = drawn / seg1Len;
      ctx.lineTo(p0.x + (p1.x - p0.x) * f, p0.y + (p1.y - p0.y) * f);
    } else {
      ctx.lineTo(p1.x, p1.y);
      const f = (drawn - seg1Len) / seg2Len;
      ctx.lineTo(p1.x + (p2.x - p1.x) * f, p1.y + (p2.y - p1.y) * f);
    }
  };

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  tracePath();
  ctx.strokeStyle = 'rgba(251, 146, 60, 0.72)';
  ctx.lineWidth = 14;
  ctx.stroke();

  tracePath();
  ctx.strokeStyle = '#fffbeb';
  ctx.lineWidth = 7.5;
  ctx.stroke();
  ctx.restore();
}

function drawShockwave(
  ctx: CanvasRenderingContext2D,
  progress: number,
  radius: number,
  colorRgb: string
): void {
  if (progress <= 0 || progress >= 1) return;
  const eased = easeOutCubic(progress);
  const alpha = (1 - eased) * 0.75;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = `rgba(${colorRgb}, ${alpha.toFixed(3)})`;
  ctx.lineWidth = Math.max(1.2, (1 - eased) * 6.5);
  ctx.beginPath();
  ctx.arc(PORTAL_CENTER, PORTAL_CENTER, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function sparkColorAtLife(lifeRatio: number): { halo: string; core: string } {
  if (lifeRatio < 0.22) {
    return { halo: '254, 240, 138', core: '255, 251, 235' };
  }
  if (lifeRatio < 0.58) {
    return { halo: '245, 158, 11', core: '251, 146, 60' };
  }
  return { halo: '220, 38, 38', core: '234, 88, 12' };
}

function createTangentSpark(
  angle: number,
  radius: number,
  speedMin: number,
  speedMax: number,
  radialKickMax: number,
  kind: 'streak' | 'ember' = 'streak'
): PortalParticle {
  const x = PORTAL_CENTER + Math.cos(angle) * radius;
  const y = PORTAL_CENTER + Math.sin(angle) * radius;
  const tangent = angle + Math.PI / 2 + randBetween(-0.34, 0.34);
  const speed = randBetween(speedMin, speedMax);
  const radial = randBetween(0.35, radialKickMax);
  const vx = Math.cos(tangent) * speed + Math.cos(angle) * radial;
  const vy = Math.sin(tangent) * speed + Math.sin(angle) * radial;
  return {
    kind,
    x,
    y,
    prevX: x,
    prevY: y,
    vx,
    vy,
    age: 0,
    maxAge: kind === 'streak' ? randBetween(260, 560) : randBetween(340, 620),
    size: kind === 'streak' ? randBetween(1.4, 2.7) : randBetween(1.5, 3.0),
    len: 0,
    angle: tangent,
    vAngle: 0,
    gravity: 0.125,
    drag: 0.962,
    seed: Math.random() * Math.PI * 2,
    brightness: randBetween(0.78, 1.0),
  };
}

function spawnShatterBurst(particles: PortalParticle[], radius: number): void {
  // 115 fiery tangent + radial streaks
  for (let i = 0; i < 115; i++) {
    const angle = (Math.PI * 2 * i) / 115 + randBetween(-0.08, 0.08);
    const x = PORTAL_CENTER + Math.cos(angle) * radius;
    const y = PORTAL_CENTER + Math.sin(angle) * radius;
    const dir = angle + 0.45 + randBetween(-0.5, 0.5);
    const speed = randBetween(4.2, 13.8);
    particles.push({
      kind: 'streak',
      x,
      y,
      prevX: x,
      prevY: y,
      vx: Math.cos(dir) * speed,
      vy: Math.sin(dir) * speed,
      age: 0,
      maxAge: randBetween(440, 820),
      size: randBetween(1.6, 3.2),
      len: 0,
      angle: dir,
      vAngle: 0,
      gravity: 0.135,
      drag: 0.954,
      seed: Math.random() * Math.PI * 2,
      brightness: randBetween(0.85, 1.0),
    });
  }

  // 52 glittering embers
  for (let i = 0; i < 52; i++) {
    const angle = Math.random() * Math.PI * 2;
    const r = radius + randBetween(-4, 4);
    const x = PORTAL_CENTER + Math.cos(angle) * r;
    const y = PORTAL_CENTER + Math.sin(angle) * r;
    const dir = angle + randBetween(-0.85, 0.85);
    const speed = randBetween(1.8, 6.6);
    particles.push({
      kind: 'ember',
      x,
      y,
      prevX: x,
      prevY: y,
      vx: Math.cos(dir) * speed,
      vy: Math.sin(dir) * speed,
      age: 0,
      maxAge: randBetween(520, 860),
      size: randBetween(1.8, 3.4),
      len: 0,
      angle: dir,
      vAngle: 0,
      gravity: 0.09,
      drag: 0.968,
      seed: Math.random() * Math.PI * 2,
      brightness: randBetween(0.75, 1.0),
    });
  }

  // 18 glowing arc ring shards breaking loose
  for (let i = 0; i < 18; i++) {
    const angle = (Math.PI * 2 * i) / 18 + randBetween(-0.1, 0.1);
    const x = PORTAL_CENTER + Math.cos(angle) * radius;
    const y = PORTAL_CENTER + Math.sin(angle) * radius;
    const tangent = angle + Math.PI / 2;
    const dir = angle + randBetween(-0.25, 0.35);
    const speed = randBetween(2.6, 6.2);
    particles.push({
      kind: 'shard',
      x,
      y,
      prevX: x,
      prevY: y,
      vx: Math.cos(dir) * speed + Math.cos(tangent) * 1.4,
      vy: Math.sin(dir) * speed + Math.sin(tangent) * 1.4,
      age: 0,
      maxAge: randBetween(260, 460),
      size: randBetween(2.6, 4.2),
      len: randBetween(8, 16),
      angle: tangent,
      vAngle: randBetween(-0.08, 0.08),
      gravity: 0.075,
      drag: 0.965,
      seed: Math.random() * Math.PI * 2,
      brightness: 1.0,
    });
  }
}

export function CelebrationOverlay({ event, style = 'portal', onDone }: Props) {
  if (!event || style === 'off') return null;
  if (style === 'rings') {
    return <ClassicRingsCard key={event.id} event={event} onDone={onDone} />;
  }
  return <SparkPortalCard key={event.id} event={event} onDone={onDone} />;
}

function SparkPortalCard({
  event,
  onDone,
}: {
  event: CelebrationEvent;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reducedMotion = prefersReducedMotionQuery();
  const exiting = useCelebrationLifecycle(
    reducedMotion ? 550 : 1520,
    reducedMotion ? 800 : 1880,
    onDone
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = PORTAL_SIZE * dpr;
    canvas.height = PORTAL_SIZE * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (reducedMotion) {
      ctx.clearRect(0, 0, PORTAL_SIZE, PORTAL_SIZE);
      drawPortalBackdrop(ctx, 1);
      drawFieryRingArc(ctx, -Math.PI / 2, Math.PI * 1.5, PORTAL_RADIUS, 0, 1, 0);
      drawPortalCheckmark(ctx, 1, 1);
      return;
    }

    const particles: PortalParticle[] = [];
    let rafId: number | null = null;
    let startTime = performance.now();
    let lastTime = startTime;
    let tipSpawnAcc = 0;
    let rimSpawnAcc = 0;
    let closedTriggered = false;
    let shatterTriggered = false;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const dtMs = Math.min(40, Math.max(4, now - lastTime));
      const dt = dtMs / 16.6667;
      lastTime = now;

      ctx.clearRect(0, 0, PORTAL_SIZE, PORTAL_SIZE);

      // Soft dark vignette behind portal so fire sparks pop in Light & Dark themes
      let backdropAlpha = 1;
      if (elapsed < 150) {
        backdropAlpha = elapsed / 150;
      } else if (elapsed > 1060) {
        backdropAlpha = Math.max(0, 1 - (elapsed - 1060) / 700);
      }
      drawPortalBackdrop(ctx, backdropAlpha);

      const startAngle = -Math.PI / 2;

      // Phase 1: 0 -> 740 ms single ring sweep with tangential tip spark spray
      if (elapsed < 740) {
        const sweepP = 1 - Math.pow(1 - elapsed / 740, 2.4);
        const endAngle = startAngle + sweepP * Math.PI * 2;
        drawFieryRingArc(ctx, startAngle, endAngle, PORTAL_RADIUS, elapsed, 1, 1.35);

        // Moving leading hot flare
        const tipX = PORTAL_CENTER + Math.cos(endAngle) * PORTAL_RADIUS;
        const tipY = PORTAL_CENTER + Math.sin(endAngle) * PORTAL_RADIUS;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const tipGrad = ctx.createRadialGradient(tipX, tipY, 0, tipX, tipY, 20);
        tipGrad.addColorStop(0, 'rgba(255, 251, 235, 0.98)');
        tipGrad.addColorStop(0.32, 'rgba(251, 191, 36, 0.72)');
        tipGrad.addColorStop(1, 'rgba(234, 88, 12, 0)');
        ctx.fillStyle = tipGrad;
        ctx.beginPath();
        ctx.arc(tipX, tipY, 20, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Spawn ~8.5 hot tangential sparks per 60fps frame at the leading tip
        tipSpawnAcc += 8.5 * dt;
        while (tipSpawnAcc >= 1) {
          tipSpawnAcc -= 1;
          particles.push(
            createTangentSpark(
              endAngle + randBetween(-0.04, 0.02),
              PORTAL_RADIUS + randBetween(-1.5, 1.5),
              3.4,
              9.6,
              1.9,
              Math.random() < 0.78 ? 'streak' : 'ember'
            )
          );
        }

        // Subtle crackle sparks along the already-lit arc
        if (sweepP > 0.08) {
          rimSpawnAcc += 2.6 * dt;
          while (rimSpawnAcc >= 1) {
            rimSpawnAcc -= 1;
            const arcAngle = randBetween(startAngle, endAngle);
            particles.push(
              createTangentSpark(
                arcAngle,
                PORTAL_RADIUS + randBetween(-2, 2),
                2.0,
                5.2,
                1.0,
                Math.random() < 0.55 ? 'streak' : 'ember'
              )
            );
          }
        }
      } else {
        // Phase 2 trigger at 740 ms: closure flash + sparks at 12 o'clock
        if (!closedTriggered) {
          closedTriggered = true;
          for (let i = 0; i < 26; i++) {
            particles.push(
              createTangentSpark(
                startAngle + randBetween(-0.22, 0.22),
                PORTAL_RADIUS + randBetween(-2, 2),
                3.2,
                9.2,
                2.4,
                i % 3 === 0 ? 'ember' : 'streak'
              )
            );
          }
        }

        // Phase 3 trigger at 1020 ms: ring shatters into ~185 sparks & shards
        if (elapsed >= 1020 && !shatterTriggered) {
          shatterTriggered = true;
          spawnShatterBurst(particles, PORTAL_RADIUS);
        }

        // Phase 2 solid pulsing ring (740 -> 1020 ms) + break-up dissolution (1020 -> 1140 ms)
        if (elapsed < 1020) {
          const phase2Frac = (elapsed - 740) / 280;
          const breathRadius = PORTAL_RADIUS * (1 + Math.sin(phase2Frac * Math.PI) * 0.05);
          drawFieryRingArc(
            ctx,
            startAngle,
            startAngle + Math.PI * 2,
            breathRadius,
            elapsed,
            1.05,
            1.65
          );

          rimSpawnAcc += 5.0 * dt;
          while (rimSpawnAcc >= 1) {
            rimSpawnAcc -= 1;
            const rimAngle = randBetween(0, Math.PI * 2);
            particles.push(
              createTangentSpark(
                rimAngle,
                breathRadius + randBetween(-1.5, 1.5),
                2.6,
                6.4,
                1.5,
                Math.random() < 0.7 ? 'streak' : 'ember'
              )
            );
          }
        } else if (elapsed < 1140) {
          const breakP = (elapsed - 1020) / 120;
          const intensity = Math.max(0, 1 - breakP);
          const chunks = 8;
          for (let c = 0; c < chunks; c++) {
            const cStart = startAngle + (Math.PI * 2 * c) / chunks + breakP * 0.14;
            const cSpan = ((Math.PI * 2) / chunks) * Math.max(0.15, 0.8 - breakP * 0.7);
            drawFieryRingArc(
              ctx,
              cStart,
              cStart + cSpan,
              PORTAL_RADIUS + breakP * 6,
              elapsed,
              intensity,
              2.2
            );
          }
        }

        // Shockwave 1: Closure wave (740 -> 1100 ms)
        if (elapsed < 1100) {
          const w1 = (elapsed - 740) / 360;
          drawShockwave(ctx, w1, PORTAL_RADIUS * (1 + easeOutCubic(w1) * 0.85), '251, 191, 36');
        }

        // Shockwave 2: Shatter wave (1020 -> 1480 ms)
        if (elapsed >= 1020 && elapsed < 1480) {
          const w2 = (elapsed - 1020) / 460;
          drawShockwave(ctx, w2, PORTAL_RADIUS * (1 + easeOutCubic(w2) * 1.4), '251, 146, 60');
        }

        // Center checkmark (draws 740 -> 960 ms, holds, fades 1260 -> 1600 ms)
        const checkDrawP = easeOutCubic((elapsed - 740) / 220);
        const checkAlpha =
          elapsed < 1260 ? 1 : Math.max(0, 1 - (elapsed - 1260) / 340);
        drawPortalCheckmark(ctx, checkDrawP, checkAlpha);
      }

      // Update & render all active portal particles
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';

      let writeIdx = 0;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i]!;
        p.age += dtMs;
        if (p.age >= p.maxAge) continue;
        particles[writeIdx++] = p;

        p.prevX = p.x;
        p.prevY = p.y;
        const dragPow = Math.pow(p.drag, dt);
        p.vx *= dragPow;
        p.vy = p.vy * dragPow + p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.angle += p.vAngle * dt;

        const u = p.age / p.maxAge;
        const fade = u < 0.14 ? u / 0.14 : Math.max(0, 1 - (u - 0.14) / 0.86);
        const { halo, core } = sparkColorAtLife(u);

        if (p.kind === 'streak') {
          const tailX = p.x - p.vx * 2.7;
          const tailY = p.y - p.vy * 2.7;
          const a = fade * p.brightness;

          ctx.strokeStyle = `rgba(${halo}, ${(a * 0.45).toFixed(3)})`;
          ctx.lineWidth = p.size * 1.85;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(tailX, tailY);
          ctx.stroke();

          ctx.strokeStyle = `rgba(${core}, ${Math.min(1, a * 0.95).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.9, p.size * 0.8);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(tailX, tailY);
          ctx.stroke();
        } else if (p.kind === 'ember') {
          const twinkle = 0.55 + 0.45 * Math.sin(elapsed * 0.045 + p.seed);
          const a = fade * twinkle * p.brightness;
          const r = p.size * (1 - u * 0.35);

          ctx.fillStyle = `rgba(${halo}, ${(a * 0.35).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r * 1.9, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = `rgba(${core}, ${Math.min(1, a).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Glowing ring arc shard
          const a = fade * p.brightness;
          const halfLen = (p.len * (1 - u * 0.45)) / 2;
          const dx = Math.cos(p.angle) * halfLen;
          const dy = Math.sin(p.angle) * halfLen;

          ctx.strokeStyle = `rgba(${halo}, ${(a * 0.55).toFixed(3)})`;
          ctx.lineWidth = p.size * 1.9;
          ctx.beginPath();
          ctx.moveTo(p.x - dx, p.y - dy);
          ctx.lineTo(p.x + dx, p.y + dy);
          ctx.stroke();

          ctx.strokeStyle = `rgba(${core}, ${Math.min(1, a).toFixed(3)})`;
          ctx.lineWidth = Math.max(1.2, p.size * 0.85);
          ctx.beginPath();
          ctx.moveTo(p.x - dx, p.y - dy);
          ctx.lineTo(p.x + dx, p.y + dy);
          ctx.stroke();
        }
      }
      particles.length = writeIdx;
      ctx.restore();

      if (elapsed < 1880 || particles.length > 0) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, PORTAL_SIZE, PORTAL_SIZE);
        rafId = null;
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [reducedMotion]);

  const { kindLabel, displayTitle, progressText } = buildCelebrationMeta(event, t);

  return (
    <div className="pointer-events-none fixed inset-0 z-[80] flex items-center justify-center overflow-hidden p-4">
      <div
        data-testid="celebration-overlay"
        data-style="portal"
        role="status"
        aria-live="polite"
        onClick={onDone}
        className={`pointer-events-auto relative flex max-w-xs cursor-pointer flex-col items-center select-none ${
          exiting ? 'celebration-fade-out' : ''
        }`}
      >
        <div className="relative flex h-48 w-48 items-center justify-center">
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-1/2 h-[440px] w-[440px] -translate-x-1/2 -translate-y-1/2"
          />
        </div>

        <CelebrationPill
          kindLabel={kindLabel}
          displayTitle={displayTitle}
          progressText={progressText}
          variant="portal"
        />
      </div>
    </div>
  );
}

function ClassicRingsCard({
  event,
  onDone,
}: {
  event: CelebrationEvent;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reducedMotion = prefersReducedMotionQuery();
  const exiting = useCelebrationLifecycle(
    reducedMotion ? 550 : 1480,
    reducedMotion ? 800 : 1840,
    onDone
  );

  useEffect(() => {
    if (reducedMotion) return;

    let rafId: number | null = null;
    const burstTimer = window.setTimeout(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = 320;
      canvas.width = size * dpr;
      canvas.height = size * dpr;
      ctx.scale(dpr, dpr);

      const styles = getComputedStyle(document.documentElement);
      const primaryColor = styles.getPropertyValue('--ui-primary').trim() || '#3b82f6';
      const detailColor = styles.getPropertyValue('--ui-detail').trim() || '#06b6d4';
      const palette = ['#34d399', '#10b981', detailColor, primaryColor, '#a78bfa', '#fde047', '#ffffff'];

      const cx = size / 2;
      const cy = size / 2;
      const ringRadii = [86, 68, 50];
      const particles: SparkParticle[] = [];

      for (let i = 0; i < 44; i++) {
        const baseRadius = ringRadii[i % ringRadii.length]! * 0.78;
        const angle = (Math.PI * 2 * i) / 44 + (Math.random() - 0.5) * 0.25;
        const speed = 2.4 + Math.random() * 4.4;
        const swirl = 0.28;
        particles.push({
          x: cx + Math.cos(angle) * baseRadius,
          y: cy + Math.sin(angle) * baseRadius,
          vx: Math.cos(angle + swirl) * speed,
          vy: Math.sin(angle + swirl) * speed,
          color: palette[i % palette.length]!,
          size: 1.8 + Math.random() * 2.4,
          isStreak: i % 2 === 0,
          life: 0,
          maxLife: 34 + Math.random() * 20,
        });
      }

      const tick = () => {
        ctx.clearRect(0, 0, size, size);
        let alive = 0;

        for (const p of particles) {
          p.life += 1;
          if (p.life >= p.maxLife) continue;
          alive += 1;

          p.vx *= 0.93;
          p.vy *= 0.93;
          p.x += p.vx;
          p.y += p.vy;

          const progress = p.life / p.maxLife;
          const alpha = progress < 0.2 ? progress / 0.2 : Math.max(0, 1 - (progress - 0.2) / 0.8);

          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.fillStyle = p.color;
          ctx.strokeStyle = p.color;

          if (p.isStreak) {
            ctx.lineWidth = p.size * 0.85;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x - p.vx * 2.5, p.y - p.vy * 2.5);
            ctx.stroke();
          } else {
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size * (1 - progress * 0.35), 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        if (alive > 0) {
          rafId = window.requestAnimationFrame(tick);
        } else {
          ctx.clearRect(0, 0, size, size);
          rafId = null;
        }
      };

      rafId = window.requestAnimationFrame(tick);
    }, 390);

    return () => {
      window.clearTimeout(burstTimer);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [reducedMotion]);

  const { kindLabel, displayTitle, progressText } = buildCelebrationMeta(event, t);

  return (
    <div className="pointer-events-none fixed inset-0 z-[80] flex items-center justify-center overflow-hidden p-4">
      <div
        data-testid="celebration-overlay"
        data-style="rings"
        role="status"
        aria-live="polite"
        onClick={onDone}
        className={`pointer-events-auto relative flex max-w-xs cursor-pointer flex-col items-center select-none ${
          exiting ? 'celebration-fade-out' : ''
        }`}
      >
        {/* Radial Spark Canvas */}
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-1/2 -z-0 h-[320px] w-[320px] -translate-x-1/2 -translate-y-[58%]"
        />

        {/* Watch Dial Rings */}
        <div
          className="celebration-pop-in relative flex h-44 w-44 items-center justify-center rounded-full border border-white/15 bg-slate-950/92 shadow-2xl ring-4 ring-emerald-400/20 backdrop-blur-md"
          style={{
            boxShadow:
              '0 22px 50px -10px rgba(0, 0, 0, 0.7), 0 0 36px -4px rgba(16, 185, 129, 0.35)',
          }}
        >
          <svg viewBox="0 0 220 220" className="h-full w-full" aria-hidden="true">
            <defs>
              <linearGradient id="celeb-grad-outer" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#10b981" />
                <stop offset="100%" stopColor="#6ee7b7" />
              </linearGradient>
              <linearGradient id="celeb-grad-mid" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="var(--ui-detail)" />
                <stop offset="100%" stopColor="#38bdf8" />
              </linearGradient>
              <linearGradient id="celeb-grad-inner" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="var(--ui-primary)" />
                <stop offset="100%" stopColor="#a78bfa" />
              </linearGradient>
            </defs>

            {/* Expanding Shockwave on Closure */}
            <circle
              cx="110"
              cy="110"
              r="88"
              fill="none"
              stroke="#34d399"
              strokeWidth="4"
              className="celebration-shockwave"
            />

            {/* Three Concentric Activity-Style Rings */}
            {RINGS.map((ring) => (
              <g key={ring.r} transform="rotate(-90 110 110)">
                <circle
                  cx="110"
                  cy="110"
                  r={ring.r}
                  fill="none"
                  stroke="rgba(148, 163, 184, 0.18)"
                  strokeWidth="13.5"
                />
                <circle
                  cx="110"
                  cy="110"
                  r={ring.r}
                  fill="none"
                  stroke={`url(#${ring.gradId})`}
                  strokeWidth="13.5"
                  strokeLinecap="round"
                  className="celebration-ring-arc"
                  style={
                    {
                      '--ring-len': `${ring.len.toFixed(2)}`,
                      '--ring-delay': ring.delay,
                      filter: 'drop-shadow(0 0 6px rgba(52, 211, 153, 0.45))',
                    } as React.CSSProperties
                  }
                />
              </g>
            ))}

            {/* Center Checkmark */}
            <path
              d="M84 112 L102 130 L138 92"
              fill="none"
              stroke="#ffffff"
              strokeWidth="8.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="celebration-check-path"
              style={{
                filter: 'drop-shadow(0 0 8px rgba(255, 255, 255, 0.5))',
              }}
            />
          </svg>
        </div>

        <CelebrationPill
          kindLabel={kindLabel}
          displayTitle={displayTitle}
          progressText={progressText}
          variant="rings"
        />
      </div>
    </div>
  );
}
