import { useEffect, useState } from 'react';
import type { FocusSessionDetail } from '@solo-sprints/shared';

function computeLiveSeconds(session: FocusSessionDetail | null): number {
  if (!session) return 0;
  let totalMs = 0;
  const now = Date.now();
  for (const iv of session.intervals) {
    const s = Date.parse(iv.startedAt);
    const e = iv.endedAt ? Date.parse(iv.endedAt) : session.status === 'running' ? now : s;
    if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) {
      totalMs += e - s;
    }
  }
  return Math.max(0, Math.floor(totalMs / 1000));
}

export function useFocusTimer(session: FocusSessionDetail | null): number {
  const [seconds, setSeconds] = useState<number>(() => computeLiveSeconds(session));

  useEffect(() => {
    setSeconds(computeLiveSeconds(session));
    if (!session || session.status !== 'running') return;
    const id = window.setInterval(() => {
      setSeconds(computeLiveSeconds(session));
    }, 500);
    return () => window.clearInterval(id);
  }, [session]);

  return seconds;
}

export function formatDurationHms(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}
