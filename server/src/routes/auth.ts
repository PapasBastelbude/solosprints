import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { DbInstance } from '../db/database.js';
import {
  clearAuthCookie,
  isAuthenticatedRequest,
  safeEqual,
  setAuthCookie,
} from '../middleware/auth.js';

export function createAuthRouter(db: DbInstance, config: AppConfig): Router {
  const router = Router();

  router.get('/status', (req, res) => {
    const passwordRequired = Boolean(config.appPassword);
    const authenticated = isAuthenticatedRequest(req, db, config);
    res.json({ passwordRequired, authenticated });
  });

  router.post('/login', (req, res) => {
    if (!config.appPassword) {
      res.json({ ok: true, authenticated: true });
      return;
    }
    const body = z.object({ password: z.string() }).parse(req.body);
    if (!safeEqual(body.password, config.appPassword)) {
      res.status(401).json({ error: 'INVALID_PASSWORD', message: 'Invalid password.' });
      return;
    }
    setAuthCookie(res, config.appPassword);
    res.json({ ok: true, authenticated: true });
  });

  router.post('/logout', (_req, res) => {
    clearAuthCookie(res);
    res.json({ ok: true });
  });

  return router;
}
