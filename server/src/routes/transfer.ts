import { Router } from 'express';
import type { AppConfig } from '../config.js';
import type { DbInstance } from '../db/database.js';
import { resetWorkspaceData, seedDemoWorkspace } from '../db/seed.js';
import { exportWorkspace, validateAndImportWorkspace } from '../domain/exportImport.js';
import { scheduleGoogleCalendarAutoSync } from '../domain/googleCalendarSync.js';

export function createTransferRouter(db: DbInstance, config?: AppConfig): Router {
  const router = Router();

  router.get('/export', (_req, res) => {
    const payload = exportWorkspace(db);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="solo-sprints-backup-${new Date().toISOString().slice(0, 10)}.json"`
    );
    res.json(payload);
  });

  router.post('/import', (req, res) => {
    const dryRun = req.query.dryRun === 'true';
    const result = validateAndImportWorkspace(db, req.body, { dryRun });
    if (!dryRun) {
      scheduleGoogleCalendarAutoSync(db, config);
    }
    res.json(result);
  });

  router.post('/demo-seed', (_req, res) => {
    seedDemoWorkspace(db);
    scheduleGoogleCalendarAutoSync(db, config);
    res.json({ ok: true });
  });

  router.post('/reset-workspace', (_req, res) => {
    resetWorkspaceData(db);
    scheduleGoogleCalendarAutoSync(db, config);
    res.json({ ok: true });
  });

  return router;
}
