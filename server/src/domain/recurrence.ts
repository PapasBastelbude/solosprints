import type { RecurrenceRule } from '@solo-sprints/shared';

export function computeNextOccurrence(
  fromIso: string,
  rule: RecurrenceRule | null | undefined
): string | null {
  if (!rule || rule.frequency === 'none') return null;

  const base = new Date(fromIso);
  if (Number.isNaN(base.getTime())) return null;

  const next = new Date(base.getTime());
  switch (rule.frequency) {
    case 'daily':
      next.setUTCDate(next.getUTCDate() + 1);
      return next.toISOString();
    case 'weekdays': {
      do {
        next.setUTCDate(next.getUTCDate() + 1);
      } while (next.getUTCDay() === 0 || next.getUTCDay() === 6);
      return next.toISOString();
    }
    case 'weekly':
      next.setUTCDate(next.getUTCDate() + 7);
      return next.toISOString();
    case 'biweekly':
      next.setUTCDate(next.getUTCDate() + 14);
      return next.toISOString();
    case 'monthly':
      next.setUTCMonth(next.getUTCMonth() + 1);
      return next.toISOString();
    case 'custom_days': {
      const interval = Math.max(1, Math.round(rule.intervalDays || 1));
      next.setUTCDate(next.getUTCDate() + interval);
      return next.toISOString();
    }
    default:
      return null;
  }
}

export function computeNextFutureOccurrence(
  fromIso: string,
  rule: RecurrenceRule | null | undefined,
  referenceDate: Date = new Date()
): string | null {
  if (!rule || rule.frequency === 'none') return null;

  const base = new Date(fromIso);
  if (Number.isNaN(base.getTime())) return null;

  const endOfTodayMs = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
    23,
    59,
    59,
    999
  ).getTime();
  const thresholdMs = Math.max(referenceDate.getTime(), endOfTodayMs);

  let candidate = computeNextOccurrence(fromIso, rule);
  if (!candidate) return null;

  const MAX_STEPS = 5000;
  let steps = 0;
  while (candidate && Date.parse(candidate) <= thresholdMs && steps < MAX_STEPS) {
    candidate = computeNextOccurrence(candidate, rule);
    steps += 1;
  }

  if (candidate && Date.parse(candidate) <= thresholdMs) {
    // Fallback for extremely old start dates: rebase near referenceDate while preserving UTC time-of-day
    const rebased = new Date(
      Date.UTC(
        referenceDate.getUTCFullYear(),
        referenceDate.getUTCMonth(),
        referenceDate.getUTCDate() - 1,
        base.getUTCHours(),
        base.getUTCMinutes(),
        base.getUTCSeconds(),
        base.getUTCMilliseconds()
      )
    ).toISOString();
    candidate = computeNextOccurrence(rebased, rule);
    let fallbackSteps = 0;
    while (candidate && Date.parse(candidate) <= thresholdMs && fallbackSteps < 60) {
      candidate = computeNextOccurrence(candidate, rule);
      fallbackSteps += 1;
    }
  }

  return candidate;
}

export function recurrenceToRRule(rule: RecurrenceRule | null | undefined): string | null {
  if (!rule || rule.frequency === 'none') return null;
  switch (rule.frequency) {
    case 'daily':
      return 'FREQ=DAILY';
    case 'weekdays':
      return 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
    case 'weekly':
      return 'FREQ=WEEKLY';
    case 'biweekly':
      return 'FREQ=WEEKLY;INTERVAL=2';
    case 'monthly':
      return 'FREQ=MONTHLY';
    case 'custom_days': {
      const interval = Math.max(1, Math.round(rule.intervalDays || 1));
      return `FREQ=DAILY;INTERVAL=${interval}`;
    }
    default:
      return null;
  }
}
