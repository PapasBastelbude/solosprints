import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { syncWorkspaceToGoogleCalendar } from '../src/domain/googleCalendarSync.js';
import { createTestContext } from './testHelpers.js';

interface RecordedCall {
  method: string;
  url: string;
  body: unknown;
}

function createMockGoogleFetch(options?: {
  initialCalendars?: Array<{ id: string; summary: string }>;
  forcePutStatusOnce?: { eventId: string; status: number };
  forceListStatus?: number;
}) {
  const calls: RecordedCall[] = [];
  const calendars = [...(options?.initialCalendars || [])];
  const remoteEvents = new Map<string, { calendarId: string; body: Record<string, unknown> }>();
  let nextCalIdx = 1;
  let nextEvtIdx = 1;
  let pendingPutStatus = options?.forcePutStatusOnce ? { ...options.forcePutStatusOnce } : null;

  const fetchFn: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();
    const rawBody = typeof init?.body === 'string' ? init.body : undefined;
    let parsedBody: unknown = undefined;
    if (rawBody) {
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = rawBody;
      }
    }
    calls.push({ method, url, body: parsedBody });

    const jsonResponse = (status: number, data: unknown) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    // OAuth token refresh
    if (url === 'https://oauth2.googleapis.com/token') {
      return jsonResponse(200, { access_token: 'mock-access-token' });
    }

    // Calendar list
    if (url.startsWith('https://www.googleapis.com/calendar/v3/users/me/calendarList')) {
      if (options?.forceListStatus) {
        return jsonResponse(options.forceListStatus, { error: 'Forced list error' });
      }
      return jsonResponse(200, { items: calendars });
    }

    // Create secondary calendar
    if (url === 'https://www.googleapis.com/calendar/v3/calendars' && method === 'POST') {
      const payload = parsedBody as { summary: string };
      const created = { id: `cal-solo-${nextCalIdx++}`, summary: payload.summary };
      calendars.push(created);
      return jsonResponse(200, created);
    }

    // Event create
    const createMatch = /^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(
      url
    );
    if (createMatch && method === 'POST') {
      const calId = decodeURIComponent(createMatch[1]);
      if (!calendars.some((c) => c.id === calId)) {
        return jsonResponse(404, { error: 'Calendar not found' });
      }
      const evtId = `gcal-evt-${nextEvtIdx++}`;
      remoteEvents.set(evtId, { calendarId: calId, body: parsedBody as Record<string, unknown> });
      return jsonResponse(200, { id: evtId, htmlLink: `https://calendar.google.com/event/${evtId}` });
    }

    // Event update / delete
    const itemMatch =
      /^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/([^/]+)\/events\/([^/]+)$/.exec(
        url
      );
    if (itemMatch) {
      const calId = decodeURIComponent(itemMatch[1]);
      const evtId = decodeURIComponent(itemMatch[2]);

      if (method === 'PUT') {
        if (pendingPutStatus && pendingPutStatus.eventId === evtId) {
          const st = pendingPutStatus.status;
          pendingPutStatus = null;
          return jsonResponse(st, { error: 'Simulated PUT failure' });
        }
        if (!remoteEvents.has(evtId)) {
          return jsonResponse(404, { error: 'Event not found' });
        }
        remoteEvents.set(evtId, { calendarId: calId, body: parsedBody as Record<string, unknown> });
        return jsonResponse(200, { id: evtId });
      }

      if (method === 'DELETE') {
        const existed = remoteEvents.delete(evtId);
        return existed ? new Response(null, { status: 204 }) : jsonResponse(410, { error: 'Gone' });
      }
    }

    return jsonResponse(500, { error: `Unhandled mock fetch: ${method} ${url}` });
  };

  return { fetchFn, calls, calendars, remoteEvents };
}

describe('Google Calendar Dedicated Push-Sync', () => {
  it('requests full calendar scope in OAuth URL and clears sync state on disconnect', async () => {
    const { db, app } = createTestContext({
      googleClientId: 'cid-123',
      googleClientSecret: 'csec-456',
    });

    const authRes = await request(app).get('/api/v1/calendar/google/auth-url');
    expect(authRes.status).toBe(200);
    const parsed = new URL(authRes.body.url);
    const scopes = (parsed.searchParams.get('scope') || '').split(' ');
    expect(scopes).toContain('https://www.googleapis.com/auth/calendar');
    expect(scopes).toContain('https://www.googleapis.com/auth/tasks');

    // Simulate connected state & sync mapping row
    db.prepare(
      `UPDATE workspace_settings
       SET googleRefreshToken = 'rt-1', googleConnectedEmail = 'user@example.com',
           googleCalendarId = 'cal-solo-1', googleCalendarName = 'Solo Sprints',
           googleLastSyncAt = '2026-11-23T08:00:00.000Z'
       WHERE id = 1`
    ).run();
    db.prepare(
      `INSERT INTO google_calendar_sync_map (entityType, entityId, calendarId, googleEventId, payloadHash, syncedAt)
       VALUES ('sidequest', 'sq-1', 'cal-solo-1', 'evt-1', 'abc', '2026-11-23T08:00:00.000Z')`
    ).run();

    const beforeSettings = (await request(app).get('/api/v1/workspace/settings')).body;
    expect(beforeSettings.googleSyncedEventCount).toBe(1);
    expect(beforeSettings.googleCalendarName).toBe('Solo Sprints');

    const disc = await request(app).post('/api/v1/calendar/google/disconnect');
    expect(disc.status).toBe(200);

    const afterSettings = (await request(app).get('/api/v1/workspace/settings')).body;
    expect(afterSettings.googleConnectedEmail).toBeNull();
    expect(afterSettings.googleCalendarId).toBeNull();
    expect(afterSettings.googleCalendarName).toBeNull();
    expect(afterSettings.googleSyncedEventCount).toBe(0);
  });

  it('creates dedicated "Solo Sprints" calendar, reconciles updates/deletes idempotently, and handles 404 recreation & task toggle', async () => {
    const { db, config, app } = createTestContext({
      googleClientId: 'cid-123',
      googleClientSecret: 'csec-456',
    });

    db.prepare(
      `UPDATE workspace_settings
       SET googleRefreshToken = 'rt-valid', googleConnectedEmail = 'solo@example.com'
       WHERE id = 1`
    ).run();

    const cols = (await request(app).get('/api/v1/workspace/columns')).body as Array<{
      id: string;
      category: string;
    }>;
    const colOpen = cols.find((c) => c.category === 'open')!;
    const colDone = cols.find((c) => c.category === 'done')!;

    const proj = (
      await request(app).post('/api/v1/workspace/projects').send({ name: '3D-Druck' })
    ).body;

    // 1. Due open task
    const task = (
      await request(app).post('/api/v1/work-items').send({
        title: 'Düse wechseln',
        projectId: proj.id,
        columnId: colOpen.id,
        dueDate: '2026-12-03T12:00:00.000Z',
      })
    ).body;

    // 2. Active sprint
    const sprint = (
      await request(app)
        .post('/api/v1/sprints')
        .send({
          name: 'Sprint Kalendertest',
          goal: 'Alles testen',
          startDate: '2026-12-01T00:00:00.000Z',
          endDate: '2026-12-07T12:00:00.000Z',
          budgetMinutes: 360,
          bufferMinutes: 60,
          startImmediately: true,
        })
    ).body;

    // 3. Open sidequest with 30m earlier reminder
    const sq = (
      await request(app).post('/api/v1/sidequests').send({
        title: 'Müll rausbringen',
        notes: 'Gelber Sack',
        dueAt: '2026-12-02T19:00:00.000Z',
        reminderAt: '2026-12-02T18:30:00.000Z',
        recurrence: { frequency: 'weekly' },
      })
    ).body;

    // 4. Scheduled daily ritual
    const templates = (await request(app).get('/api/v1/rituals/templates')).body as Array<{
      id: string;
      type: string;
    }>;
    const dailyTpl = templates.find((t) => t.type === 'daily')!;
    const occ = (
      await request(app).post('/api/v1/rituals/occurrences').send({
        templateId: dailyTpl.id,
        scheduledAt: '2026-12-01T20:00:00.000Z',
        recurrence: { frequency: 'daily' },
      })
    ).body;

    // First sync creates secondary "Solo Sprints" calendar + 4 events
    const mock1 = createMockGoogleFetch();
    const res1 = await syncWorkspaceToGoogleCalendar(db, config, { fetchFn: mock1.fetchFn });
    expect(res1.calendarName).toBe('Solo Sprints');
    expect(res1.created).toBe(4);
    expect(res1.updated).toBe(0);
    expect(res1.deleted).toBe(0);
    expect(res1.totalActive).toBe(4);
    expect(mock1.calendars).toHaveLength(1);
    expect(mock1.remoteEvents.size).toBe(4);

    // Check payload specifics (timeZone + RRULE on ritual/sidequest, custom reminder, project task prefix)
    const sqRemote = Array.from(mock1.remoteEvents.values()).find((e) =>
      String(e.body.summary).includes('Müll rausbringen')
    )!;
    expect(sqRemote.body.recurrence).toEqual(['RRULE:FREQ=WEEKLY']);
    expect((sqRemote.body.start as { timeZone?: string }).timeZone).toBeTruthy();
    expect(
      (sqRemote.body.reminders as { overrides: Array<{ minutes: number }> }).overrides[0].minutes
    ).toBe(30);

    const taskRemote = Array.from(mock1.remoteEvents.values()).find((e) =>
      String(e.body.summary).includes('Düse wechseln')
    )!;
    expect(taskRemote.body.summary).toBe('[3D-Druck] Düse wechseln');
    expect((taskRemote.body.start as { date?: string }).date).toBe('2026-12-03');

    // Second sync immediately after -> zero writes!
    const callsBefore2 = mock1.calls.length;
    const res2 = await syncWorkspaceToGoogleCalendar(db, config, { fetchFn: mock1.fetchFn });
    expect(res2.unchanged).toBe(4);
    expect(res2.created).toBe(0);
    expect(res2.updated).toBe(0);
    expect(res2.deleted).toBe(0);
    const eventWriteCallsInRes2 = mock1.calls
      .slice(callsBefore2)
      .filter((c) => c.url.includes('/events') && ['POST', 'PUT', 'DELETE'].includes(c.method));
    expect(eventWriteCallsInRes2).toHaveLength(0);

    // Update sidequest, move task to Done, complete daily ritual without recurrence
    await request(app).patch(`/api/v1/sidequests/${sq.id}`).send({ title: 'Müll & Papier' });
    await request(app).patch(`/api/v1/work-items/${task.id}/move`).send({ columnId: colDone.id });
    await request(app).post(`/api/v1/rituals/occurrences/${occ.id}/complete`).send({
      answers: [],
      createNextRecurrence: false,
    });

    const res3 = await syncWorkspaceToGoogleCalendar(db, config, { fetchFn: mock1.fetchFn });
    expect(res3.updated).toBe(1); // Sidequest updated via PUT
    expect(res3.deleted).toBe(2); // Done task & completed ritual removed via DELETE
    expect(res3.unchanged).toBe(1); // Sprint unchanged
    expect(mock1.remoteEvents.size).toBe(2);

    // Simulate 404 on PUT when updating sprint -> recreates cleanly via POST
    await request(app).patch(`/api/v1/sprints/${sprint.id}`).send({ goal: 'Neues Ziel' });
    const sprintMapRow = db
      .prepare("SELECT googleEventId FROM google_calendar_sync_map WHERE entityType = 'sprint' AND entityId = ?")
      .get(sprint.id) as { googleEventId: string };

    const mock404 = createMockGoogleFetch({
      initialCalendars: [...mock1.calendars],
      forcePutStatusOnce: { eventId: sprintMapRow.googleEventId, status: 404 },
    });
    // Seed existing surviving sidequest event into mock404 so only sprint updates
    for (const [eid, val] of mock1.remoteEvents.entries()) {
      mock404.remoteEvents.set(eid, val);
    }
    const res4 = await syncWorkspaceToGoogleCalendar(db, config, { fetchFn: mock404.fetchFn });
    expect(res4.created).toBe(1); // Recreated via POST after 404 on PUT
    expect(res4.unchanged).toBe(1);

    // Reconnecting / clearing calendarId reuses existing "Solo Sprints" calendar instead of creating a duplicate
    db.prepare('UPDATE workspace_settings SET googleCalendarId = NULL WHERE id = 1').run();
    const res5 = await syncWorkspaceToGoogleCalendar(db, config, { fetchFn: mock404.fetchFn });
    expect(res5.calendarId).toBe(res1.calendarId);
    expect(mock404.calendars).toHaveLength(1);

    // Re-add a due open task, sync, then disable googleSyncIncludeTasks -> deletes task event cleanly
    await request(app)
      .patch(`/api/v1/work-items/${task.id}/move`)
      .send({ columnId: colOpen.id });
    await syncWorkspaceToGoogleCalendar(db, config, { fetchFn: mock404.fetchFn });
    await request(app)
      .patch('/api/v1/workspace/settings')
      .send({ googleSyncIncludeTasks: false });
    const res6 = await syncWorkspaceToGoogleCalendar(db, config, { fetchFn: mock404.fetchFn });
    expect(res6.deleted).toBe(1);

    // Error handling stores user-friendly googleLastSyncError on 403
    db.prepare('UPDATE workspace_settings SET googleCalendarId = NULL WHERE id = 1').run();
    const mock403 = createMockGoogleFetch({ forceListStatus: 403 });
    await expect(
      syncWorkspaceToGoogleCalendar(db, config, { fetchFn: mock403.fetchFn })
    ).rejects.toThrow();
    const errSettings = (await request(app).get('/api/v1/workspace/settings')).body;
    expect(errSettings.googleLastSyncError).toContain('HTTP 403');
  });
});
