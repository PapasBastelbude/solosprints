import Database from 'better-sqlite3';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../src/db/migrations.js';
import {
  extractGeminiErrorMessage,
  listGeminiModels,
  normalizeGeminiModel,
} from '../src/domain/geminiPlanner.js';
import { generatePlanningProposal } from '../src/domain/planningEngine.js';
import { createTestContext } from './testHelpers.js';

describe('Sprint Capacity & Gemini AI Planning Proposal', () => {
  it('calculates 6h - 1h = 5h net budget, counts 45m XL carryover, separates unestimated/blocked items, rejects hallucinated/excluded AI IDs, and makes zero silent DB changes', async () => {
    const { db, app } = createTestContext();

    // Planned sprint: 6h budget (360m), 1h buffer (60m) -> 300m available
    const sprint = (
      await request(app)
        .post('/api/v1/sprints')
        .send({
          name: 'Planungssprint',
          goal: 'Bahnsteig fertigstellen',
          startDate: '2026-11-10T00:00:00.000Z',
          endDate: '2026-11-17T23:59:59.000Z',
          budgetMinutes: 360,
          bufferMinutes: 60,
        })
    ).body;

    // 1. Carried-over XL ticket (240m default) with 45m remainingMinutes override -> counts as 45m!
    const xlCarry = (
      await request(app).post('/api/v1/work-items').send({
        title: 'XL Restaufwand 45m',
        size: 'XL',
        remainingMinutes: 45,
      })
    ).body;

    // 2. Normal eligible M ticket (60m)
    const normalM = (
      await request(app).post('/api/v1/work-items').send({
        title: 'Normales M-Ticket',
        size: 'M',
      })
    ).body;

    // 3. Large eligible XL ticket (240m) -> 45 + 60 + 240 = 345 > 300! Triggers overflow guard if AI picks all three!
    const bigXL = (
      await request(app).post('/api/v1/work-items').send({
        title: 'Großes XL-Ticket',
        size: 'XL',
      })
    ).body;

    // 4. Unestimated ticket
    const unestimated = (
      await request(app).post('/api/v1/work-items').send({
        title: 'Ungeschätztes Ticket',
      })
    ).body;

    // 5. Externally blocked ticket (unclear release date)
    const extBlocked = (
      await request(app).post('/api/v1/work-items').send({
        title: 'Extern blockiert',
        size: 'S',
        externalDependency: 'Warte auf Materiallieferung',
        externalDependencyDate: null,
      })
    ).body;

    // 6. Internally blocked ticket (blocker not done)
    const blockerTask = (
      await request(app).post('/api/v1/work-items').send({
        title: 'Voraussetzung offen',
        size: 'S',
      })
    ).body;
    const intBlocked = (
      await request(app).post('/api/v1/work-items').send({
        title: 'Intern blockiert',
        size: 'S',
      })
    ).body;
    await request(app)
      .post(`/api/v1/work-items/${blockerTask.id}/relations`)
      .send({ targetId: intBlocked.id, type: 'blocks' });

    // Configure dummy Gemini key in settings
    await request(app)
      .patch('/api/v1/workspace/settings')
      .send({ geminiApiKey: 'test-key-123', geminiModel: 'models/gemini-3.8-flash' });

    // Mock Gemini returning: xlCarry, normalM, hallucinated ID, extBlocked (excluded!), and bigXL (exceeds 300m budget!)
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary: 'Fokus auf Restaufwand und M-Ticket.',
                      selected: [
                        { workItemId: xlCarry.id, rationale: 'Fast fertig (45 Min)' },
                        { workItemId: normalM.id, rationale: 'Kernaufgabe (60 Min)' },
                        { workItemId: 'hallucinated-fake-id', rationale: 'Fake' },
                        { workItemId: extBlocked.id, rationale: 'Should be stripped!' },
                        { workItemId: bigXL.id, rationale: 'Would exceed 300m!' },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const proposal = await generatePlanningProposal(db, sprint.id, {
      useAi: true,
      language: 'de',
      fetchFn: mockFetch,
    });

    expect(proposal.mode).toBe('gemini');
    expect(proposal.netBudgetMinutes).toBe(300);
    expect(proposal.remainingAvailableMinutes).toBe(300);
    expect(proposal.recommended.map((r) => r.workItemId)).toEqual([xlCarry.id, normalM.id]);
    expect(proposal.proposedTotalMinutes).toBe(105); // 45 + 60
    expect(proposal.overflowWarnings).toHaveLength(1);
    expect(proposal.overflowWarnings[0].workItemId).toBe(bigXL.id);
    expect(proposal.unestimated.map((u) => u.workItem.id)).toContain(unestimated.id);
    expect(proposal.excluded.map((e) => e.workItem.id)).toContain(extBlocked.id);
    expect(proposal.excluded.map((e) => e.workItem.id)).toContain(intBlocked.id);

    // Crucial: Generating proposal made ZERO changes to sprint memberships!
    const sprintCheck = await request(app).get(`/api/v1/sprints/${sprint.id}`);
    expect(sprintCheck.body.items).toHaveLength(0);

    // Also test missing API key falls back cleanly without breaking planning
    await request(app).patch('/api/v1/workspace/settings').send({ geminiApiKey: null });
    const fallbackRes = await request(app)
      .post(`/api/v1/sprints/${sprint.id}/planning-proposal`)
      .send({ useAi: true, language: 'de' });
    expect(fallbackRes.status).toBe(200);
    expect(fallbackRes.body.mode).toBe('deterministic_fallback');
    expect(fallbackRes.body.recommended.length).toBeGreaterThan(0);
  });

  it('normalizes model names, parses Google error JSON cleanly, filters listed Gemini models, and migrates deprecated defaults in v5', () => {
    expect(normalizeGeminiModel('  models/gemini-3.8-flash  ')).toBe('gemini-3.8-flash');
    expect(normalizeGeminiModel('gemini-3.5-flash')).toBe('gemini-3.5-flash');
    expect(normalizeGeminiModel('   ')).toBe('gemini-3.8-flash');

    const parsedErr = extractGeminiErrorMessage(
      404,
      JSON.stringify({
        error: {
          code: 404,
          message:
            'This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest capabilities.',
        },
      })
    );
    expect(parsedErr).toBe(
      'HTTP 404: This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest capabilities.'
    );

    // Migration v5 upgrades deprecated defaults on existing v4 DB while leaving custom IDs intact
    const makeV4Db = (initialModel: string) => {
      const db = new Database(':memory:');
      const now = '2026-11-24T12:00:00.000Z';
      db.exec(`
        CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, appliedAt TEXT NOT NULL);
        CREATE TABLE workspace_settings (id INTEGER PRIMARY KEY, geminiModel TEXT NOT NULL);
      `);
      db.prepare(
        'INSERT INTO schema_migrations VALUES (1, ?, ?), (2, ?, ?), (3, ?, ?), (4, ?, ?)'
      ).run('v1', now, 'v2', now, 'v3', now, 'v4', now);
      db.prepare('INSERT INTO workspace_settings (id, geminiModel) VALUES (1, ?)').run(
        initialModel
      );
      runMigrations(db);
      return (
        db.prepare('SELECT geminiModel FROM workspace_settings WHERE id = 1').get() as {
          geminiModel: string;
        }
      ).geminiModel;
    };

    expect(makeV4Db('gemini-2.5-flash')).toBe('gemini-3.8-flash');
    expect(makeV4Db('gemini-2.0-flash')).toBe('gemini-3.8-flash');
    expect(makeV4Db('gemini-4.0-custom')).toBe('gemini-4.0-custom');
  });

  it('lists and sorts generateContent Gemini models from API while excluding embedding and audio/tts models', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-embedding-001',
              displayName: 'Embedding',
              supportedGenerationMethods: ['embedContent'],
            },
            {
              name: 'models/gemini-3.5-flash-tts',
              displayName: 'TTS',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/gemini-3.5-flash',
              displayName: 'Gemini 3.5 Flash',
              supportedGenerationMethods: ['generateContent', 'countTokens'],
            },
            {
              name: 'models/gemini-3.8-pro',
              displayName: 'Gemini 3.8 Pro',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/gemini-3.8-flash',
              displayName: 'Gemini 3.8 Flash',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const res = await listGeminiModels('key-ok', mockFetch);
    expect(res.ok).toBe(true);
    expect(res.models.map((m) => m.id)).toEqual([
      'gemini-3.8-flash',
      'gemini-3.8-pro',
      'gemini-3.5-flash',
    ]);
  });
});
