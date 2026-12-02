import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AppConfig } from '../config.js';
import type { DbInstance } from '../db/database.js';
import { getRawSettings } from '../db/mappers.js';

const COOKIE_NAME = 'solo_sprints_session';

function signSessionToken(password: string): string {
  return createHmac('sha256', password).update('solo-sprints-v1').digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function setAuthCookie(res: Response, password: string): void {
  res.cookie(COOKIE_NAME, signSessionToken(password), {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

export function isAuthenticatedRequest(
  req: Request,
  db: DbInstance,
  config: AppConfig
): boolean {
  // Check bearer apiToken first (works both with and without APP_PASSWORD)
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const settings = getRawSettings(db);
    if (token && settings.apiToken && safeEqual(token, settings.apiToken)) {
      return true;
    }
  }

  if (!config.appPassword) {
    return true;
  }

  const cookieVal = req.cookies?.[COOKIE_NAME];
  if (typeof cookieVal === 'string' && cookieVal.length > 0) {
    return safeEqual(cookieVal, signSessionToken(config.appPassword));
  }

  return false;
}

export function createAuthMiddleware(db: DbInstance, config: AppConfig): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const p = req.path;
    if (
      p === '/health' ||
      p === '/v1/auth/status' ||
      p === '/v1/auth/login' ||
      p === '/v1/auth/logout' ||
      p === '/v1/calendar/feed.ics' ||
      p === '/v1/calendar/google/callback'
    ) {
      return next();
    }

    if (isAuthenticatedRequest(req, db, config)) {
      return next();
    }

    res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Authentication required.',
    });
  };
}
