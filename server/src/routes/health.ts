import { Router } from 'express';
import type { DbInstance } from '../db/database.js';

export function createHealthRouter(db: DbInstance): Router {
  const router = Router();
  router.get('/', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ ok: true, service: 'solo-sprints', timestamp: new Date().toISOString() });
  });
  return router;
}
