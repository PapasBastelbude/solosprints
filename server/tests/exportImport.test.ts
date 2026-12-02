import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { seedDemoWorkspace } from '../src/db/seed.js';
import { createTestContext } from './testHelpers.js';

describe('Versioned JSON Export, Dry-Run & Restore Import', () => {
  it('exports workspace cleanly (without API secrets), previews dry-run, and restores full state with identical IDs, relations, and sprint snapshots', async () => {
    const ctxA = createTestContext();
    seedDemoWorkspace(ctxA.db);

    // Set a Gemini key & custom UI colors in A and ensure export NEVER leaks key while preserving UI colors
    await request(ctxA.app)
      .patch('/api/v1/workspace/settings')
      .send({
        geminiApiKey: 'super-secret-gemini-key',
        uiPrimaryColor: '#0ea5e9',
        uiDetailColor: '#10b981',
        uiSurfaceColor: '#020617',
      });

    const exportRes = await request(ctxA.app).get('/api/v1/export');
    expect(exportRes.status).toBe(200);
    const exported = exportRes.body;
    expect(exported.schemaVersion).toBe(1);
    expect(exported.settings.uiPrimaryColor).toBe('#0ea5e9');
    expect(exported.settings.uiDetailColor).toBe('#10b981');
    expect(JSON.stringify(exported)).not.toContain('super-secret-gemini-key');
    expect(exported.projects).toHaveLength(2);
    expect(exported.workflowColumns).toHaveLength(4);
    expect(exported.taskRelations).toHaveLength(1);

    // Dry-run import into fresh instance B
    const ctxB = createTestContext();
    const dryRes = await request(ctxB.app)
      .post('/api/v1/import?dryRun=true')
      .send(exported);
    expect(dryRes.status).toBe(200);
    expect(dryRes.body.valid).toBe(true);
    expect(dryRes.body.dryRun).toBe(true);
    expect(dryRes.body.counts.projects).toBe(2);

    // Dry-run must NOT have mutated B
    const projectsBefore = (await request(ctxB.app).get('/api/v1/workspace/projects')).body;
    expect(projectsBefore).toHaveLength(0);

    // Real import into B
    const importRes = await request(ctxB.app).post('/api/v1/import').send(exported);
    expect(importRes.status).toBe(200);
    expect(importRes.body.valid).toBe(true);
    expect(importRes.body.dryRun).toBe(false);

    const projectsAfter = (await request(ctxB.app).get('/api/v1/workspace/projects')).body;
    expect(projectsAfter.map((p: { id: string }) => p.id)).toEqual(
      exported.projects.map((p: { id: string }) => p.id)
    );

    const detailXl = (await request(ctxB.app).get('/api/v1/work-items/wi-bl-xl')).body;
    expect(detailXl.relations).toHaveLength(1);
    expect(detailXl.relations[0].otherItemId).toBe('wi-sp-2');

    // Verify .ics calendar feed & restored UI colors
    const settingsB = (await request(ctxB.app).get('/api/v1/workspace/settings')).body;
    expect(settingsB.uiPrimaryColor).toBe('#0ea5e9');
    expect(settingsB.uiDetailColor).toBe('#10b981');
    const icsRes = await request(ctxB.app).get(
      `/api/v1/calendar/feed.ics?token=${settingsB.calendarFeedToken}`
    );
    expect(icsRes.status).toBe(200);
    expect(icsRes.text).toContain('BEGIN:VCALENDAR');
    expect(icsRes.text).toContain('Müll rausbringen');

    // Verify backwards compatibility when importing backup without ui*Color keys
    const legacyBackup = structuredClone(exported);
    delete legacyBackup.settings.uiPrimaryColor;
    delete legacyBackup.settings.uiDetailColor;
    delete legacyBackup.settings.uiSurfaceColor;
    const legacyRes = await request(ctxB.app).post('/api/v1/import').send(legacyBackup);
    expect(legacyRes.status).toBe(200);
    expect(legacyRes.body.valid).toBe(true);
  });
});
