import { createHash } from 'node:crypto';
import type { GoogleCalendarSyncResult } from '@solo-sprints/shared';
import type { AppConfig } from '../config.js';
import type { DbInstance } from '../db/database.js';
import {
  getRawSettings,
  mapRitualOccurrence,
  mapSidequest,
  mapSprint,
} from '../db/mappers.js';
import {
  ensureSoloSprintsCalendar,
  getEffectiveGoogleOAuthConfig,
  getGoogleAccessToken,
} from './calendarService.js';
import { DomainError } from './errors.js';
import { recurrenceToRRule } from './recurrence.js';

export type SyncEntityType = 'ritual' | 'sidequest' | 'sprint' | 'task';

interface GoogleEventBody {
  summary: string;
  description?: string;
  start: { dateTime: string; timeZone: string } | { date: string };
  end: { dateTime: string; timeZone: string } | { date: string };
  recurrence?: string[];
  reminders: {
    useDefault: boolean;
    overrides?: Array<{ method: 'popup'; minutes: number }>;
  };
  extendedProperties: {
    private: {
      soloSprintsType: SyncEntityType;
      soloSprintsId: string;
    };
  };
}

interface DesiredCalendarEvent {
  entityType: SyncEntityType;
  entityId: string;
  payloadHash: string;
  body: GoogleEventBody;
}

interface SyncMapRow {
  entityType: SyncEntityType;
  entityId: string;
  calendarId: string;
  googleEventId: string;
  payloadHash: string;
  syncedAt: string;
}

interface SyncQueueState {
  timer: ReturnType<typeof setTimeout> | null;
  inFlight: boolean;
  pending: boolean;
}

const syncQueues = new WeakMap<DbInstance, SyncQueueState>();

export function getLocalTimeZone(): string {
  return (
    process.env.TZ?.trim() ||
    Intl.DateTimeFormat().resolvedOptions().timeZone ||
    'Europe/Berlin'
  );
}

function toLocalYmdInTz(iso: string, timeZone: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function addOneDayYmd(ymd: string): string {
  const ms = Date.parse(`${ymd}T12:00:00Z`);
  if (Number.isNaN(ms)) return ymd;
  return new Date(ms + 86_400_000).toISOString().slice(0, 10);
}

function hashEventBody(body: GoogleEventBody): string {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 24);
}

function makeKey(entityType: SyncEntityType, entityId: string): string {
  return `${entityType}:${entityId}`;
}

function formatSyncError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('HTTP 403') || raw.toLowerCase().includes('insufficient')) {
    return 'Fehlende Google-Kalender-Berechtigung (HTTP 403). Bitte Google-Konto in den Einstellungen neu verbinden, damit der eigene „Solo Sprints“-Kalender verwaltet werden darf.';
  }
  if (raw.includes('refresh failed (400)') || raw.includes('refresh failed (401)')) {
    return 'Google-Sitzung abgelaufen (Refresh Token ungültig). Bitte Google-Konto in den Einstellungen neu verbinden.';
  }
  return raw.slice(0, 280);
}

/**
 * Collects all active rituals, open dated sidequests, planned/active sprints,
 * and optionally open due tasks that belong in the dedicated "Solo Sprints" calendar.
 */
export function collectDesiredCalendarEvents(
  db: DbInstance,
  includeTasks: boolean,
  timeZone: string
): DesiredCalendarEvent[] {
  const desired: DesiredCalendarEvent[] = [];

  // 1. Scheduled Rituals
  const ritualRows = db
    .prepare("SELECT * FROM ritual_occurrences WHERE status = 'scheduled' ORDER BY scheduledAt ASC")
    .all() as Array<Record<string, unknown>>;

  for (const row of ritualRows) {
    const occ = mapRitualOccurrence(row);
    const start = new Date(occ.scheduledAt);
    if (Number.isNaN(start.getTime())) continue;
    const end = new Date(start.getTime() + Math.max(5, occ.durationMinutes) * 60_000);
    const rrule = recurrenceToRRule(occ.recurrence);

    const body: GoogleEventBody = {
      summary: `[Ritual] ${occ.title}`,
      ...(occ.notes ? { description: occ.notes } : { description: `Ritual (${occ.type})` }),
      start: { dateTime: start.toISOString(), timeZone },
      end: { dateTime: end.toISOString(), timeZone },
      ...(rrule ? { recurrence: [`RRULE:${rrule}`] } : {}),
      reminders: {
        useDefault: false,
        overrides: [{ method: 'popup', minutes: 10 }],
      },
      extendedProperties: {
        private: { soloSprintsType: 'ritual', soloSprintsId: occ.id },
      },
    };
    desired.push({
      entityType: 'ritual',
      entityId: occ.id,
      payloadHash: hashEventBody(body),
      body,
    });
  }

  // 2. Open Sidequests with dueAt
  const sidequestRows = db
    .prepare("SELECT * FROM sidequests WHERE status = 'open' AND dueAt IS NOT NULL")
    .all() as Array<Record<string, unknown>>;

  for (const row of sidequestRows) {
    const sq = mapSidequest(row);
    if (!sq.dueAt) continue;
    const start = new Date(sq.dueAt);
    if (Number.isNaN(start.getTime())) continue;
    const end = new Date(start.getTime() + 15 * 60_000);
    const rrule = recurrenceToRRule(sq.recurrence);

    let reminderMinutes = 15;
    if (sq.reminderAt) {
      const remMs = Date.parse(sq.reminderAt);
      if (!Number.isNaN(remMs) && remMs <= start.getTime()) {
        reminderMinutes = Math.min(40320, Math.max(0, Math.round((start.getTime() - remMs) / 60_000)));
      }
    }

    const body: GoogleEventBody = {
      summary: `[Sidequest] ${sq.title}`,
      ...(sq.notes ? { description: sq.notes } : {}),
      start: { dateTime: start.toISOString(), timeZone },
      end: { dateTime: end.toISOString(), timeZone },
      ...(rrule ? { recurrence: [`RRULE:${rrule}`] } : {}),
      reminders: {
        useDefault: false,
        overrides: [{ method: 'popup', minutes: reminderMinutes }],
      },
      extendedProperties: {
        private: { soloSprintsType: 'sidequest', soloSprintsId: sq.id },
      },
    };
    desired.push({
      entityType: 'sidequest',
      entityId: sq.id,
      payloadHash: hashEventBody(body),
      body,
    });
  }

  // 3. Active & Planned Sprint ends (all-day events)
  const sprintRows = db
    .prepare("SELECT * FROM sprints WHERE status IN ('active', 'planned')")
    .all() as Array<Record<string, unknown>>;

  for (const row of sprintRows) {
    const sp = mapSprint(row);
    const ymd = toLocalYmdInTz(sp.endDate, timeZone);
    if (!ymd) continue;

    const body: GoogleEventBody = {
      summary: `[Sprint-Ende] ${sp.name}`,
      ...(sp.goal ? { description: sp.goal } : {}),
      start: { date: ymd },
      end: { date: addOneDayYmd(ymd) },
      reminders: {
        useDefault: false,
        overrides: [{ method: 'popup', minutes: 60 }],
      },
      extendedProperties: {
        private: { soloSprintsType: 'sprint', soloSprintsId: sp.id },
      },
    };
    desired.push({
      entityType: 'sprint',
      entityId: sp.id,
      payloadHash: hashEventBody(body),
      body,
    });
  }

  // 4. Optional open Tasks with dueDate (all-day events)
  if (includeTasks) {
    const taskRows = db
      .prepare(
        `SELECT wi.id, wi.title, wi.description, wi.dueDate, p.name as projectName
         FROM work_items wi
         JOIN workflow_columns wc ON wc.id = wi.columnId
         LEFT JOIN projects p ON p.id = wi.projectId
         WHERE wi.archived = 0
           AND wi.dueDate IS NOT NULL
           AND wc.category != 'done'`
      )
      .all() as Array<{
      id: string;
      title: string;
      description: string | null;
      dueDate: string;
      projectName: string | null;
    }>;

    for (const task of taskRows) {
      const ymd = toLocalYmdInTz(task.dueDate, timeZone);
      if (!ymd) continue;

      const prefix = task.projectName ? `[${task.projectName}]` : '[Task]';
      const body: GoogleEventBody = {
        summary: `${prefix} ${task.title}`,
        ...(task.description ? { description: task.description } : {}),
        start: { date: ymd },
        end: { date: addOneDayYmd(ymd) },
        reminders: { useDefault: true },
        extendedProperties: {
          private: { soloSprintsType: 'task', soloSprintsId: task.id },
        },
      };
      desired.push({
        entityType: 'task',
        entityId: task.id,
        payloadHash: hashEventBody(body),
        body,
      });
    }
  }

  return desired;
}

/**
 * Reconciles all active Solo Sprints calendar items with the dedicated "Solo Sprints"
 * Google Calendar using outbound HTTPS API calls (no reverse proxy needed).
 */
export async function syncWorkspaceToGoogleCalendar(
  db: DbInstance,
  config: AppConfig,
  options?: { fetchFn?: typeof fetch }
): Promise<GoogleCalendarSyncResult> {
  const fetchImpl = options?.fetchFn || fetch;
  const oauth = getEffectiveGoogleOAuthConfig(
    db,
    config.googleClientId,
    config.googleClientSecret
  );
  if (!oauth.clientId || !oauth.clientSecret || !oauth.refreshToken) {
    throw new DomainError(400, 'GOOGLE_NOT_CONNECTED', 'Google account is not connected.');
  }

  const timeZone = getLocalTimeZone();

  try {
    const accessToken = await getGoogleAccessToken(
      oauth.clientId,
      oauth.clientSecret,
      oauth.refreshToken,
      fetchImpl
    );

    const rawSettings = getRawSettings(db);
    const includeTasks =
      rawSettings.googleSyncIncludeTasks === undefined ||
      rawSettings.googleSyncIncludeTasks === null
        ? true
        : Boolean(rawSettings.googleSyncIncludeTasks);

    let { calendarId, calendarName } = await ensureSoloSprintsCalendar({
      db,
      accessToken,
      timeZone,
      fetchFn: fetchImpl,
    });

    const desired = collectDesiredCalendarEvents(db, includeTasks, timeZone);
    const desiredByKey = new Map(
      desired.map((evt) => [makeKey(evt.entityType, evt.entityId), evt])
    );

    const existingRows = db
      .prepare('SELECT * FROM google_calendar_sync_map')
      .all() as SyncMapRow[];
    const existingByKey = new Map(
      existingRows.map((row) => [makeKey(row.entityType, row.entityId), row])
    );

    const upsertMapStmt = db.prepare(
      `INSERT INTO google_calendar_sync_map (entityType, entityId, calendarId, googleEventId, payloadHash, syncedAt)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(entityType, entityId) DO UPDATE SET
         calendarId = excluded.calendarId,
         googleEventId = excluded.googleEventId,
         payloadHash = excluded.payloadHash,
         syncedAt = excluded.syncedAt`
    );
    const deleteMapStmt = db.prepare(
      'DELETE FROM google_calendar_sync_map WHERE entityType = ? AND entityId = ?'
    );

    let created = 0;
    let updated = 0;
    let deleted = 0;
    let unchanged = 0;
    const now = new Date().toISOString();

    const createRemoteEvent = async (
      targetCalId: string,
      evt: DesiredCalendarEvent
    ): Promise<string> => {
      const encodedCal = encodeURIComponent(targetCalId);
      const res = await fetchImpl(
        `https://www.googleapis.com/calendar/v3/calendars/${encodedCal}/events`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(evt.body),
        }
      );
      if (res.status === 404) {
        // Secondary calendar itself may have been deleted in Google Calendar; verify & re-ensure once
        db.prepare('UPDATE workspace_settings SET googleCalendarId = NULL WHERE id = 1').run();
        const reensured = await ensureSoloSprintsCalendar({
          db,
          accessToken,
          timeZone,
          forceVerify: true,
          fetchFn: fetchImpl,
        });
        calendarId = reensured.calendarId;
        calendarName = reensured.calendarName;
        const retryRes = await fetchImpl(
          `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(evt.body),
          }
        );
        if (!retryRes.ok) {
          const err = await retryRes.text().catch(() => '');
          throw new Error(`Google Calendar API HTTP ${retryRes.status}: ${err.slice(0, 180)}`);
        }
        const retryCreated = (await retryRes.json()) as { id: string };
        return retryCreated.id;
      }
      if (!res.ok) {
        const err = await res.text().catch(() => '');
        throw new Error(`Google Calendar API HTTP ${res.status}: ${err.slice(0, 180)}`);
      }
      const createdJson = (await res.json()) as { id: string };
      return createdJson.id;
    };

    for (const [key, evt] of desiredByKey.entries()) {
      const mapped = existingByKey.get(key);
      if (mapped && mapped.calendarId === calendarId) {
        if (mapped.payloadHash === evt.payloadHash) {
          unchanged += 1;
          continue;
        }

        const encodedCal = encodeURIComponent(calendarId);
        const encodedEvt = encodeURIComponent(mapped.googleEventId);
        const putRes = await fetchImpl(
          `https://www.googleapis.com/calendar/v3/calendars/${encodedCal}/events/${encodedEvt}`,
          {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(evt.body),
          }
        );

        if (putRes.status === 404 || putRes.status === 410) {
          const newEventId = await createRemoteEvent(calendarId, evt);
          upsertMapStmt.run(
            evt.entityType,
            evt.entityId,
            calendarId,
            newEventId,
            evt.payloadHash,
            now
          );
          created += 1;
          continue;
        }

        if (!putRes.ok) {
          const err = await putRes.text().catch(() => '');
          throw new Error(`Google Calendar API HTTP ${putRes.status}: ${err.slice(0, 180)}`);
        }

        upsertMapStmt.run(
          evt.entityType,
          evt.entityId,
          calendarId,
          mapped.googleEventId,
          evt.payloadHash,
          now
        );
        updated += 1;
      } else {
        const newEventId = await createRemoteEvent(calendarId, evt);
        upsertMapStmt.run(
          evt.entityType,
          evt.entityId,
          calendarId,
          newEventId,
          evt.payloadHash,
          now
        );
        created += 1;
      }
    }

    // Remove obsolete events that were completed, deleted, or excluded
    for (const [key, mapped] of existingByKey.entries()) {
      if (desiredByKey.has(key)) continue;

      const encodedCal = encodeURIComponent(mapped.calendarId);
      const encodedEvt = encodeURIComponent(mapped.googleEventId);
      const delRes = await fetchImpl(
        `https://www.googleapis.com/calendar/v3/calendars/${encodedCal}/events/${encodedEvt}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );

      if (!delRes.ok && delRes.status !== 404 && delRes.status !== 410) {
        const err = await delRes.text().catch(() => '');
        throw new Error(`Google Calendar API HTTP ${delRes.status}: ${err.slice(0, 180)}`);
      }

      deleteMapStmt.run(mapped.entityType, mapped.entityId);
      deleted += 1;
    }

    db.prepare(
      'UPDATE workspace_settings SET googleLastSyncAt = ?, googleLastSyncError = NULL, updatedAt = ? WHERE id = 1'
    ).run(now, now);

    return {
      calendarId,
      calendarName,
      created,
      updated,
      deleted,
      unchanged,
      totalActive: desired.length,
      syncedAt: now,
    };
  } catch (err) {
    const message = formatSyncError(err);
    try {
      db.prepare(
        'UPDATE workspace_settings SET googleLastSyncError = ?, updatedAt = ? WHERE id = 1'
      ).run(message, new Date().toISOString());
    } catch {
      // ignore secondary persistence errors
    }
    throw err;
  }
}

/**
 * Schedules an asynchronous, debounced single-flight sync to Google Calendar
 * if Google OAuth is connected and Auto-Sync is enabled. Never throws synchronously.
 */
export function scheduleGoogleCalendarAutoSync(
  db: DbInstance,
  config?: AppConfig
): void {
  if (!config) return;
  let settings: ReturnType<typeof getRawSettings>;
  try {
    settings = getRawSettings(db);
  } catch {
    return;
  }
  if (!settings || !settings.googleRefreshToken) return;
  const autoSync =
    settings.googleCalendarAutoSync === undefined || settings.googleCalendarAutoSync === null
      ? true
      : Boolean(settings.googleCalendarAutoSync);
  if (!autoSync) return;

  const oauth = getEffectiveGoogleOAuthConfig(
    db,
    config.googleClientId,
    config.googleClientSecret
  );
  if (!oauth.clientId || !oauth.clientSecret || !oauth.refreshToken) return;

  let state = syncQueues.get(db);
  if (!state) {
    state = { timer: null, inFlight: false, pending: false };
    syncQueues.set(db, state);
  }

  const runSync = async () => {
    if (!state) return;
    if (state.inFlight) {
      state.pending = true;
      return;
    }
    state.inFlight = true;
    try {
      await syncWorkspaceToGoogleCalendar(db, config);
    } catch {
      // Errors are persisted into workspace_settings.googleLastSyncError
    } finally {
      state.inFlight = false;
      if (state.pending) {
        state.pending = false;
        void runSync();
      }
    }
  };

  if (state.timer) clearTimeout(state.timer);
  state.timer = setTimeout(() => {
    if (state) state.timer = null;
    void runSync();
  }, 800);
  state.timer.unref?.();
}
