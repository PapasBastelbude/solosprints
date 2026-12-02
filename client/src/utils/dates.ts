/**
 * Formats a Date instance as a local calendar date (`YYYY-MM-DD`).
 */
export function toLocalYmd(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Converts an ISO timestamp into the user's local calendar `YYYY-MM-DD` string.
 */
export function isoToLocalYmd(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return toLocalYmd(d);
}

/**
 * Adds whole calendar days to a `YYYY-MM-DD` string without UTC/DST shift.
 */
export function addDaysYmd(ymd: string, days: number): string {
  const ms = Date.parse(`${ymd}T12:00:00Z`);
  if (Number.isNaN(ms)) return ymd;
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

function parseYmdParts(ymd: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/**
 * Returns the ISO timestamp corresponding to 00:00:00.000 in the local timezone for `YYYY-MM-DD`.
 */
export function localStartOfDayIso(ymd: string): string {
  const parts = parseYmdParts(ymd);
  if (!parts) return new Date().toISOString();
  const [y, m, d] = parts;
  return new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();
}

/**
 * Returns the ISO timestamp corresponding to 23:59:59.999 in the local timezone for `YYYY-MM-DD`.
 */
export function localEndOfDayIso(ymd: string): string {
  const parts = parseYmdParts(ymd);
  if (!parts) return new Date().toISOString();
  const [y, m, d] = parts;
  return new Date(y, m - 1, d, 23, 59, 59, 999).toISOString();
}

/**
 * Formats an ISO timestamp as a local `<input type="datetime-local">` value (`YYYY-MM-DDTHH:mm`).
 */
export function isoToLocalDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${toLocalYmd(d)}T${hh}:${mm}`;
}

/**
 * Converts a local `<input type="datetime-local">` string (`YYYY-MM-DDTHH:mm`) to a UTC ISO string.
 */
export function localDateTimeInputToIso(val: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(val.trim());
  if (!m) {
    if (!val.trim()) return null;
    const parsed = new Date(val);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  const d = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    0,
    0
  );
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
