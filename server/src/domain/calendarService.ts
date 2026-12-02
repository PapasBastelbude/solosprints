import type { RecurrenceRule } from '@solo-sprints/shared';
import type { DbInstance } from '../db/database.js';
import { getRawSettings, mapRitualOccurrence, mapSidequest, mapSprint } from '../db/mappers.js';
import { recurrenceToRRule } from './recurrence.js';

function formatIcsUtc(isoDate: string): string {
  const d = new Date(isoDate);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function buildGoogleCalendarUrl(params: {
  title: string;
  startIso: string;
  durationMinutes?: number;
  description?: string | null;
  recurrence?: RecurrenceRule | null;
}): string {
  const duration = Math.max(5, params.durationMinutes ?? 15);
  const start = new Date(params.startIso);
  const end = new Date(start.getTime() + duration * 60_000);
  const url = new URL('https://calendar.google.com/calendar/render');
  url.searchParams.set('action', 'TEMPLATE');
  url.searchParams.set('text', params.title);
  url.searchParams.set('dates', `${formatIcsUtc(start.toISOString())}/${formatIcsUtc(end.toISOString())}`);
  if (params.description) {
    url.searchParams.set('details', params.description);
  }
  const rrule = recurrenceToRRule(params.recurrence);
  if (rrule) {
    url.searchParams.set('recur', `RRULE:${rrule}`);
  }
  return url.toString();
}

export interface IcsEventInput {
  uid: string;
  title: string;
  startIso: string;
  durationMinutes: number;
  description?: string | null;
  recurrence?: RecurrenceRule | null;
  reminderMinutesBefore?: number | null;
}

function renderIcsEvent(evt: IcsEventInput): string {
  const start = new Date(evt.startIso);
  const end = new Date(start.getTime() + Math.max(5, evt.durationMinutes) * 60_000);
  const lines = [
    'BEGIN:VEVENT',
    `UID:${evt.uid}@solo-sprints`,
    `DTSTAMP:${formatIcsUtc(new Date().toISOString())}`,
    `DTSTART:${formatIcsUtc(start.toISOString())}`,
    `DTEND:${formatIcsUtc(end.toISOString())}`,
    `SUMMARY:${escapeIcsText(evt.title)}`,
  ];
  if (evt.description) {
    lines.push(`DESCRIPTION:${escapeIcsText(evt.description)}`);
  }
  const rrule = recurrenceToRRule(evt.recurrence);
  if (rrule) {
    lines.push(`RRULE:${rrule}`);
  }
  if (evt.reminderMinutesBefore && evt.reminderMinutesBefore > 0) {
    lines.push(
      'BEGIN:VALARM',
      `TRIGGER:-PT${Math.round(evt.reminderMinutesBefore)}M`,
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(evt.title)}`,
      'END:VALARM'
    );
  }
  lines.push('END:VEVENT');
  return lines.join('\r\n');
}

export function buildSingleIcsDocument(evt: IcsEventInput): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Solo Sprints//Personal Scrum//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    renderIcsEvent(evt),
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

export function buildWorkspaceIcsFeed(db: DbInstance): string {
  const events: IcsEventInput[] = [];

  const rituals = db
    .prepare("SELECT * FROM ritual_occurrences WHERE status = 'scheduled' ORDER BY scheduledAt ASC")
    .all() as Array<Record<string, unknown>>;
  for (const r of rituals) {
    const occ = mapRitualOccurrence(r);
    events.push({
      uid: `ritual-${occ.id}`,
      title: `[Solo Sprints] ${occ.title}`,
      startIso: occ.scheduledAt,
      durationMinutes: occ.durationMinutes,
      description: occ.notes || `Ritual (${occ.type})`,
      recurrence: occ.recurrence,
      reminderMinutesBefore: 10,
    });
  }

  const sidequests = db
    .prepare("SELECT * FROM sidequests WHERE status = 'open' AND dueAt IS NOT NULL")
    .all() as Array<Record<string, unknown>>;
  for (const sqRow of sidequests) {
    const sq = mapSidequest(sqRow);
    if (!sq.dueAt) continue;
    events.push({
      uid: `sidequest-${sq.id}`,
      title: `[Sidequest] ${sq.title}`,
      startIso: sq.dueAt,
      durationMinutes: 15,
      description: sq.notes,
      recurrence: sq.recurrence,
      reminderMinutesBefore: 15,
    });
  }

  const sprints = db
    .prepare("SELECT * FROM sprints WHERE status IN ('active', 'planned')")
    .all() as Array<Record<string, unknown>>;
  for (const sRow of sprints) {
    const s = mapSprint(sRow);
    events.push({
      uid: `sprint-end-${s.id}`,
      title: `[Sprint Review/Abschluss] ${s.name}`,
      startIso: s.endDate,
      durationMinutes: 30,
      description: s.goal || undefined,
      reminderMinutesBefore: 60,
    });
  }

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Solo Sprints//Personal Scrum//DE',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Solo Sprints',
    ...events.map(renderIcsEvent),
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

// Optional Google OAuth2 Calendar & Tasks integration
export function getEffectiveGoogleOAuthConfig(
  db: DbInstance,
  envClientId?: string | null,
  envClientSecret?: string | null
): { clientId: string | null; clientSecret: string | null; refreshToken: string | null } {
  const row = getRawSettings(db);
  return {
    clientId: row.googleClientId || envClientId || null,
    clientSecret: row.googleClientSecret || envClientSecret || null,
    refreshToken: row.googleRefreshToken || null,
  };
}

export const SOLO_SPRINTS_CALENDAR_NAME = 'Solo Sprints';

export function buildGoogleOAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set(
    'scope',
    [
      'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/tasks',
      'https://www.googleapis.com/auth/userinfo.email',
    ].join(' ')
  );
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', params.state);
  return url.toString();
}

export async function exchangeGoogleAuthCode(params: {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
}): Promise<{ accessToken: string; refreshToken: string | null; email: string | null }> {
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: params.clientId,
      client_secret: params.clientSecret,
      code: params.code,
      redirect_uri: params.redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(`Google token exchange failed (${tokenRes.status})`);
  }
  const tokens = (await tokenRes.json()) as {
    access_token: string;
    refresh_token?: string;
  };

  let email: string | null = null;
  const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (userRes.ok) {
    const u = (await userRes.json()) as { email?: string };
    email = u.email || null;
  }

  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token || null,
    email,
  };
}

export async function getGoogleAccessToken(
  clientId: string,
  clientSecret: string,
  refreshToken: string,
  fetchFn: typeof fetch = fetch
): Promise<string> {
  const res = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google OAuth refresh failed (${res.status}): ${errText.slice(0, 140)}`);
  }
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

/**
 * Finds or creates the dedicated secondary Google Calendar named "Solo Sprints"
 * and persists its calendarId in workspace_settings.
 */
export async function ensureSoloSprintsCalendar(params: {
  db: DbInstance;
  accessToken: string;
  timeZone: string;
  forceVerify?: boolean;
  fetchFn?: typeof fetch;
}): Promise<{ calendarId: string; calendarName: string }> {
  const fetchImpl = params.fetchFn || fetch;
  const settings = getRawSettings(params.db);
  if (settings.googleCalendarId && !params.forceVerify) {
    return {
      calendarId: settings.googleCalendarId,
      calendarName: settings.googleCalendarName || SOLO_SPRINTS_CALENDAR_NAME,
    };
  }

  let calendarId: string | null = null;
  let calendarName = SOLO_SPRINTS_CALENDAR_NAME;

  const listRes = await fetchImpl(
    'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=owner',
    {
      headers: { Authorization: `Bearer ${params.accessToken}` },
    }
  );
  if (!listRes.ok) {
    const err = await listRes.text().catch(() => '');
    throw new Error(`Google Calendar list failed HTTP ${listRes.status}: ${err.slice(0, 180)}`);
  }

  const listData = (await listRes.json()) as {
    items?: Array<{ id?: string; summary?: string }>;
  };

  if (settings.googleCalendarId && listData.items?.some((c) => c.id === settings.googleCalendarId)) {
    const matched = listData.items.find((c) => c.id === settings.googleCalendarId)!;
    calendarId = matched.id!;
    calendarName = matched.summary || SOLO_SPRINTS_CALENDAR_NAME;
  } else {
    const existingByName = listData.items?.find(
      (c) => c.summary === SOLO_SPRINTS_CALENDAR_NAME && Boolean(c.id)
    );
    if (existingByName?.id) {
      calendarId = existingByName.id;
      calendarName = existingByName.summary || SOLO_SPRINTS_CALENDAR_NAME;
    }
  }

  if (!calendarId) {
    const createRes = await fetchImpl('https://www.googleapis.com/calendar/v3/calendars', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        summary: SOLO_SPRINTS_CALENDAR_NAME,
        description:
          'Automatisch synchronisiert von Solo Sprints (Rituale, Sidequests, Sprints & fällige Tasks)',
        timeZone: params.timeZone,
      }),
    });
    if (!createRes.ok) {
      const err = await createRes.text().catch(() => '');
      throw new Error(`Google Calendar create failed HTTP ${createRes.status}: ${err.slice(0, 180)}`);
    }
    const created = (await createRes.json()) as { id: string; summary?: string };
    calendarId = created.id;
    calendarName = created.summary || SOLO_SPRINTS_CALENDAR_NAME;
  }

  params.db
    .prepare(
      'UPDATE workspace_settings SET googleCalendarId = ?, googleCalendarName = ?, updatedAt = ? WHERE id = 1'
    )
    .run(calendarId, calendarName, new Date().toISOString());

  return { calendarId, calendarName };
}

export async function pushGoogleCalendarEvent(params: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  calendarId?: string;
  timeZone?: string;
  title: string;
  startIso: string;
  durationMinutes: number;
  description?: string | null;
  recurrence?: RecurrenceRule | null;
}): Promise<{ htmlLink: string }> {
  const accessToken = await getGoogleAccessToken(
    params.clientId,
    params.clientSecret,
    params.refreshToken
  );
  const start = new Date(params.startIso);
  const end = new Date(start.getTime() + Math.max(5, params.durationMinutes) * 60_000);
  const rrule = recurrenceToRRule(params.recurrence);
  const tz =
    params.timeZone ||
    process.env.TZ?.trim() ||
    Intl.DateTimeFormat().resolvedOptions().timeZone ||
    'Europe/Berlin';
  const targetCal = encodeURIComponent(params.calendarId || 'primary');

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${targetCal}/events`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        summary: params.title,
        description: params.description || undefined,
        start: { dateTime: start.toISOString(), timeZone: tz },
        end: { dateTime: end.toISOString(), timeZone: tz },
        recurrence: rrule ? [`RRULE:${rrule}`] : undefined,
      }),
    }
  );
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`Google Calendar API HTTP ${res.status}: ${err.slice(0, 160)}`);
  }
  const created = (await res.json()) as { htmlLink?: string };
  return { htmlLink: created.htmlLink || 'https://calendar.google.com' };
}

export async function pushGoogleTask(params: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  title: string;
  notes?: string | null;
  dueIso?: string | null;
}): Promise<{ id: string }> {
  const accessToken = await getGoogleAccessToken(
    params.clientId,
    params.clientSecret,
    params.refreshToken
  );
  const res = await fetch('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      title: params.title,
      notes: params.notes || undefined,
      due: params.dueIso ? new Date(params.dueIso).toISOString() : undefined,
    }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`Google Tasks API HTTP ${res.status}: ${err.slice(0, 160)}`);
  }
  const created = (await res.json()) as { id: string };
  return { id: created.id };
}
