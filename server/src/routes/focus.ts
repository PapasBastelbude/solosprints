import { Router } from 'express';
import { z } from 'zod';
import type { DbInstance } from '../db/database.js';
import {
  discardFocusSession,
  finishFocusSession,
  getActiveFocusSession,
  pauseFocusSession,
  resumeFocusSession,
  startFocusSession,
} from '../domain/focusEngine.js';

export function createFocusRouter(db: DbInstance): Router {
  const router = Router();

  router.get('/active', (_req, res) => {
    res.json(getActiveFocusSession(db));
  });

  router.post('/start', (req, res) => {
    const body = z
      .object({
        workItemId: z.string().min(1),
        budgetMinutes: z.number().int().positive().nullable().optional(),
        switchAction: z.enum(['finish_previous', 'discard_previous']).optional(),
      })
      .parse(req.body);
    const session = startFocusSession(db, body);
    res.status(201).json(session);
  });

  router.post('/:id/pause', (req, res) => {
    res.json(pauseFocusSession(db, req.params.id));
  });

  router.post('/:id/resume', (req, res) => {
    res.json(resumeFocusSession(db, req.params.id));
  });

  router.post('/:id/finish', (req, res) => {
    const body = z
      .object({
        idempotencyKey: z.string().optional(),
        note: z.string().nullable().optional(),
      })
      .parse(req.body || {});
    res.json(finishFocusSession(db, req.params.id, body));
  });

  router.post('/:id/discard', (req, res) => {
    res.json(discardFocusSession(db, req.params.id));
  });

  return router;
}
