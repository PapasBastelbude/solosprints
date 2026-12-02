import { createHmac } from 'node:crypto';
import type { Request } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { DbInstance } from '../db/database.js';
import {
  getRawSettings,
  mapRitualOccurrence,
  mapSidequest,
  mapWorkItem,
} from '../db/mappers.js';
import {
  buildGoogleCalendarUrl,
  buildGoogleOAuthUrl,
  buildSingleIcsDocument,
  buildWorkspaceIcsFeed,
  ensureSoloSprintsCalendar,
  exchangeGoogleAuthCode,
  getEffectiveGoogleOAuthConfig,
  getGoogleAccessToken,
  pushGoogleCalendarEvent,
  pushGoogleTask,
} from '../domain/calendarService.js';
import { DomainError } from '../domain/errors.js';
import {
  getLocalTimeZone,
  scheduleGoogleCalendarAutoSync,
  syncWorkspaceToGoogleCalendar,
} from '../domain/googleCalendarSync.js';
import { safeEqual } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';

function resolveBaseUrl(req: Request, config: AppConfig): string {
  if (config.publicUrl) return config.publicUrl;
  const rawProto = req.headers['x-forwarded-proto'];
  const proto =
    (typeof rawProto === 'string' ? rawProto.split(',')[0].trim() : '') ||
    req.protocol ||
    'http';
  const rawHost = req.headers['x-forwarded-host'];
  const host =
    (typeof rawHost === 'string' ? rawHost.split(',')[0].trim() : '') ||
    req.headers.host ||
    `localhost:${config.port}`;
  return `${proto}://${host}`;
}

function signOAuthState(secretSeed: string): string {
  const ts = String(Date.now());
  const sig = createHmac('sha256', secretSeed).update(ts).digest('hex').slice(0, 24);
  return `${ts}.${sig}`;
}

function verifyOAuthState(state: string, secretSeed: string): boolean {
  const parts = state.split('.');
  if (parts.length !== 2) return false;
  const [ts, sig] = parts;
  const expected = createHmac('sha256', secretSeed).update(ts).digest('hex').slice(0, 24);
  return safeEqual(sig, expected);
}

export function createCalendarRouter(db: DbInstance, config: AppConfig): Router {
  const router = Router();

  router.get('/feed.ics', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const settings = getRawSettings(db);
    if (!token || !settings.calendarFeedToken || !safeEqual(token, settings.calendarFeedToken)) {
      res.status(401).send('Invalid calendar feed token');
      return;
    }
    const ics = buildWorkspaceIcsFeed(db);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="solo-sprints.ics"');
    res.send(ics);
  });

  router.get('/event.ics', (req, res) => {
    const type = typeof req.query.type === 'string' ? req.query.type : '';
    const id = typeof req.query.id === 'string' ? req.query.id : '';

    if (type === 'ritual') {
      const row = db
        .prepare('SELECT * FROM ritual_occurrences WHERE id = ?')
        .get(id) as Record<string, unknown> | undefined;
      if (!row) throw new DomainError(404, 'OCCURRENCE_NOT_FOUND', 'Ritual not found.');
      const occ = mapRitualOccurrence(row);
      const ics = buildSingleIcsDocument({
        uid: `ritual-${occ.id}`,
        title: `[Solo Sprints] ${occ.title}`,
        startIso: occ.scheduledAt,
        durationMinutes: occ.durationMinutes,
        description: occ.notes,
        recurrence: occ.recurrence,
        reminderMinutesBefore: 10,
      });
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="ritual-${occ.id}.ics"`);
      res.send(ics);
      return;
    }

    if (type === 'sidequest') {
      const row = db
        .prepare('SELECT * FROM sidequests WHERE id = ?')
        .get(id) as Record<string, unknown> | undefined;
      if (!row) throw new DomainError(404, 'SIDEQUEST_NOT_FOUND', 'Sidequest not found.');
      const sq = mapSidequest(row);
      const ics = buildSingleIcsDocument({
        uid: `sidequest-${sq.id}`,
        title: `[Sidequest] ${sq.title}`,
        startIso: sq.dueAt || new Date().toISOString(),
        durationMinutes: 15,
        description: sq.notes,
        recurrence: sq.recurrence,
        reminderMinutesBefore: 15,
      });
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="sidequest-${sq.id}.ics"`);
      res.send(ics);
      return;
    }

    if (type === 'task') {
      const row = db
        .prepare('SELECT * FROM work_items WHERE id = ?')
        .get(id) as Record<string, unknown> | undefined;
      if (!row) throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', 'Task not found.');
      const wi = mapWorkItem(row);
      const ics = buildSingleIcsDocument({
        uid: `task-${wi.id}`,
        title: wi.title,
        startIso: wi.dueDate || new Date().toISOString(),
        durationMinutes: wi.remainingMinutes ?? 30,
        description: wi.description,
      });
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="task-${wi.id}.ics"`);
      res.send(ics);
      return;
    }

    throw new DomainError(400, 'INVALID_EVENT_TYPE', 'Specify type=ritual|sidequest|task and id.');
  });

  router.post('/google-link', (req, res) => {
    const body = z
      .object({
        title: z.string().min(1),
        startIso: z.string().min(1),
        durationMinutes: z.number().int().positive().optional(),
        description: z.string().nullable().optional(),
        recurrence: z
          .object({
            frequency: z.enum([
              'none',
              'daily',
              'weekdays',
              'weekly',
              'biweekly',
              'monthly',
              'custom_days',
            ]),
            intervalDays: z.number().int().positive().nullable().optional(),
          })
          .nullable()
          .optional(),
      })
      .parse(req.body);

    res.json({ url: buildGoogleCalendarUrl(body) });
  });

  router.get('/google/auth-url', (req, res) => {
    const oauth = getEffectiveGoogleOAuthConfig(db, config.googleClientId, config.googleClientSecret);
    if (!oauth.clientId || !oauth.clientSecret) {
      throw new DomainError(
        400,
        'GOOGLE_OAUTH_NOT_CONFIGURED',
        'Configure Google Client ID and Client Secret in Settings first.'
      );
    }
    const settings = getRawSettings(db);
    const redirectUri = `${resolveBaseUrl(req, config)}/api/v1/calendar/google/callback`;
    const state = signOAuthState(settings.apiToken);
    const url = buildGoogleOAuthUrl({
      clientId: oauth.clientId,
      redirectUri,
      state,
    });
    res.json({ url, redirectUri });
  });

  router.get(
    '/google/callback',
    asyncHandler(async (req, res) => {
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      const settings = getRawSettings(db);
      if (!code || !state || !verifyOAuthState(state, settings.apiToken)) {
        res.status(400).send('Invalid OAuth callback state or code.');
        return;
      }

      const oauth = getEffectiveGoogleOAuthConfig(
        db,
        config.googleClientId,
        config.googleClientSecret
      );
      if (!oauth.clientId || !oauth.clientSecret) {
        res.status(400).send('Google OAuth not configured.');
        return;
      }
      const redirectUri = `${resolveBaseUrl(req, config)}/api/v1/calendar/google/callback`;
      const tokens = await exchangeGoogleAuthCode({
        clientId: oauth.clientId,
        clientSecret: oauth.clientSecret,
        code,
        redirectUri,
      });

      db.prepare(
        `UPDATE workspace_settings
         SET googleRefreshToken = COALESCE(?, googleRefreshToken),
             googleConnectedEmail = ?,
             googleLastSyncError = NULL,
             updatedAt = ?
         WHERE id = 1`
      ).run(tokens.refreshToken, tokens.email, new Date().toISOString());

      scheduleGoogleCalendarAutoSync(db, config);

      res.redirect('/?tab=settings&googleConnected=1');
    })
  );

  router.post('/google/disconnect', (_req, res) => {
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE workspace_settings
         SET googleRefreshToken = NULL,
             googleConnectedEmail = NULL,
             googleCalendarId = NULL,
             googleCalendarName = NULL,
             googleLastSyncAt = NULL,
             googleLastSyncError = NULL,
             updatedAt = ?
         WHERE id = 1`
      ).run(new Date().toISOString());
      db.prepare('DELETE FROM google_calendar_sync_map').run();
    });
    tx();
    res.json({ ok: true });
  });

  router.post(
    '/google/sync',
    asyncHandler(async (_req, res) => {
      const result = await syncWorkspaceToGoogleCalendar(db, config);
      res.json(result);
    })
  );

  router.post(
    '/google/push-event',
    asyncHandler(async (req, res) => {
      const oauth = getEffectiveGoogleOAuthConfig(
        db,
        config.googleClientId,
        config.googleClientSecret
      );
      if (!oauth.clientId || !oauth.clientSecret || !oauth.refreshToken) {
        throw new DomainError(400, 'GOOGLE_NOT_CONNECTED', 'Google account is not connected.');
      }
      const body = z
        .object({
          title: z.string().min(1),
          startIso: z.string().min(1),
          durationMinutes: z.number().int().positive(),
          description: z.string().nullable().optional(),
          recurrence: z
            .object({
              frequency: z.enum([
                'none',
                'daily',
                'weekdays',
                'weekly',
                'biweekly',
                'monthly',
                'custom_days',
              ]),
              intervalDays: z.number().int().positive().nullable().optional(),
            })
            .nullable()
            .optional(),
        })
        .parse(req.body);

      const timeZone = getLocalTimeZone();
      const accessToken = await getGoogleAccessToken(
        oauth.clientId,
        oauth.clientSecret,
        oauth.refreshToken
      );
      const { calendarId } = await ensureSoloSprintsCalendar({
        db,
        accessToken,
        timeZone,
      });

      const result = await pushGoogleCalendarEvent({
        clientId: oauth.clientId,
        clientSecret: oauth.clientSecret,
        refreshToken: oauth.refreshToken,
        calendarId,
        timeZone,
        ...body,
      });
      res.json(result);
    })
  );

  router.post(
    '/google/push-task',
    asyncHandler(async (req, res) => {
      const oauth = getEffectiveGoogleOAuthConfig(
        db,
        config.googleClientId,
        config.googleClientSecret
      );
      if (!oauth.clientId || !oauth.clientSecret || !oauth.refreshToken) {
        throw new DomainError(400, 'GOOGLE_NOT_CONNECTED', 'Google account is not connected.');
      }
      const body = z
        .object({
          title: z.string().min(1),
          notes: z.string().nullable().optional(),
          dueIso: z.string().nullable().optional(),
        })
        .parse(req.body);

      const result = await pushGoogleTask({
        clientId: oauth.clientId,
        clientSecret: oauth.clientSecret,
        refreshToken: oauth.refreshToken,
        ...body,
      });
      res.json(result);
    })
  );

  return router;
}
