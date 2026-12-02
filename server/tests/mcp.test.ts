import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { getRawSettings } from '../src/db/mappers.js';
import { createTestContext } from './testHelpers.js';

function parseMcpToolPayload<T>(resBody: {
  result?: { content?: Array<{ type: string; text: string }>; isError?: boolean };
}): T {
  expect(resBody.result?.isError).not.toBe(true);
  const text = resBody.result?.content?.[0]?.text;
  expect(typeof text).toBe('string');
  return JSON.parse(text!) as T;
}

describe('Built-in Streamable HTTP MCP Server (/mcp)', () => {
  it('enforces Bearer/X-API-Key authentication, transport methods, protocol lifecycle, and hides secrets', async () => {
    const { db, app } = createTestContext({
      geminiApiKey: 'secret-gemini-key',
      googleClientId: 'secret-google-id',
      googleClientSecret: 'secret-google-secret',
    });
    const settings = getRawSettings(db);
    const token = settings.apiToken;
    expect(token).toBeTruthy();

    // Unauthenticated POST /mcp must return 401 even without APP_PASSWORD
    const unauth = await request(app)
      .post('/mcp')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(unauth.status).toBe(401);
    expect(unauth.headers['www-authenticate']).toContain('Bearer');

    // Wrong Bearer token must return 401
    const badAuth = await request(app)
      .post('/mcp')
      .set('Authorization', 'Bearer wrong-token')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(badAuth.status).toBe(401);

    // GET /mcp -> 405 with Allow header
    const getRes = await request(app)
      .get('/mcp')
      .set('Authorization', `Bearer ${token}`);
    expect(getRes.status).toBe(405);
    expect(getRes.headers.allow).toContain('POST');

    // DELETE /mcp -> 204
    const delRes = await request(app).delete('/mcp').set('X-API-Key', token);
    expect(delRes.status).toBe(204);

    // initialize with protocol negotiation
    const initRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${token}`)
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          clientInfo: { name: 'vitest', version: '1.0.0' },
          capabilities: {},
        },
      });
    expect(initRes.status).toBe(200);
    expect(initRes.headers['mcp-protocol-version']).toBe('2025-06-18');
    expect(initRes.body.result.protocolVersion).toBe('2025-06-18');
    expect(initRes.body.result.serverInfo.name).toBe('solo-sprints');

    // notifications/initialized -> 202 empty
    const notifRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${token}`)
      .send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(notifRes.status).toBe(202);
    expect(notifRes.text).toBe('');

    // ping + batch request
    const batchRes = await request(app)
      .post('/mcp')
      .set('X-API-Key', token)
      .send([
        { jsonrpc: '2.0', id: 10, method: 'ping' },
        { jsonrpc: '2.0', id: 11, method: 'tools/list' },
        { jsonrpc: '2.0', id: 12, method: 'resources/list' },
      ]);
    expect(batchRes.status).toBe(200);
    expect(Array.isArray(batchRes.body)).toBe(true);
    expect(batchRes.body).toHaveLength(3);
    expect(batchRes.body[0].result).toEqual({});
    expect(batchRes.body[1].result.tools).toHaveLength(26);
    expect(batchRes.body[2].result.resources).toHaveLength(2);

    // Secret safety on get_workspace_overview and resources/read
    const overviewCall = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${token}`)
      .send({
        jsonrpc: '2.0',
        id: 20,
        method: 'tools/call',
        params: { name: 'get_workspace_overview', arguments: {} },
      });
    expect(overviewCall.status).toBe(200);
    const overviewText = overviewCall.body.result.content[0].text as string;
    expect(overviewText).not.toContain(token);
    expect(overviewText).not.toContain(settings.calendarFeedToken);
    expect(overviewText).not.toContain('secret-gemini-key');
    expect(overviewText).not.toContain('secret-google-id');
    expect(overviewText).not.toContain('secret-google-secret');

    const resRead = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${token}`)
      .send({
        jsonrpc: '2.0',
        id: 21,
        method: 'resources/read',
        params: { uri: 'solo-sprints://today' },
      });
    expect(resRead.status).toBe(200);
    expect(resRead.body.result.contents[0].mimeType).toBe('application/json');
    const todayData = JSON.parse(resRead.body.result.contents[0].text);
    expect(todayData).toHaveProperty('activeSprintTasks');
    expect(todayData).toHaveProperty('openSidequests');
    expect(todayData).toHaveProperty('scheduledRituals');

    db.close();
  });

  it('creates goals, projects, milestones, fine-grained batch tasks, subtasks, and syncs with REST views', async () => {
    const { db, app } = createTestContext();
    const token = getRawSettings(db).apiToken;

    const callTool = async (name: string, args: unknown) => {
      const res = await request(app)
        .post('/mcp')
        .set('Authorization', `Bearer ${token}`)
        .send({ jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: args } });
      expect(res.status).toBe(200);
      return res.body;
    };

    // Create active sprint via REST so addToActiveSprint works end-to-end
    const now = new Date();
    const weekLater = new Date(now.getTime() + 7 * 86_400_000);
    const sprintRes = await request(app).post('/api/v1/sprints').send({
      name: 'MCP Sprint',
      startDate: now.toISOString(),
      endDate: weekLater.toISOString(),
      budgetMinutes: 600,
      bufferMinutes: 60,
      startImmediately: true,
    });
    expect(sprintRes.status).toBe(201);
    const activeSprintId = sprintRes.body.id as string;

    // 1. Create Goal, Project under Goal, and Milestone under Project
    const goal = parseMcpToolPayload<{ id: string; title: string }>(
      await callTool('create_goal', {
        title: 'Werkstatt optimieren',
        description: 'Alle feinen Verbesserungen bündeln',
      })
    );
    const project = parseMcpToolPayload<{ id: string; name: string; goalId: string | null }>(
      await callTool('create_project', {
        name: '3D-Drucker Enclosure',
        goalTitle: 'Werkstatt optimieren',
        color: '#ea580c',
      })
    );
    expect(project.goalId).toBe(goal.id);

    const milestone = parseMcpToolPayload<{ id: string; projectId: string | null }>(
      await callTool('create_milestone', {
        title: 'Lüftung & Filter',
        projectName: '3D-Drucker Enclosure',
      })
    );
    expect(milestone.projectId).toBe(project.id);

    // 2. Batch create 4 fine-grained tasks (2 project+milestone+sprint, 1 direct goal, 1 general/inbox)
    const batchResult = parseMcpToolPayload<{
      createdCount: number;
      tasks: Array<{
        id: string;
        title: string;
        projectId: string | null;
        milestoneId: string | null;
        activeSprintId: string | null;
        tags: Array<{ name: string }>;
      }>;
      autoCreatedMilestones: Array<{ id: string; title: string }>;
      autoCreatedTags: Array<{ id: string; name: string }>;
      addedToSprintIds: string[];
    }>(
      await callTool('create_tasks', {
        defaultTagNames: ['3D-Druck', 'Schnell'],
        tasks: [
          {
            title: 'HEPA-Filterhalter slicen',
            projectName: '3D-Drucker Enclosure',
            milestoneId: milestone.id,
            size: 'XS',
            addToActiveSprint: true,
          },
          {
            title: 'M4-Gewindeeinsätze einschmelzen',
            projectName: '3D-Drucker Enclosure',
            milestoneId: milestone.id,
            size: 'XS',
            addToActiveSprint: true,
          },
          {
            title: 'Werkstatt-Inventur direkt am Ziel',
            goalTitle: 'Werkstatt optimieren',
            pinnedForToday: true,
          },
          {
            title: 'Allgemeine Aufgabe für Eingang',
            projectId: null,
            needsRefinement: true,
          },
        ],
      })
    );

    expect(batchResult.createdCount).toBe(4);
    expect(batchResult.addedToSprintIds).toEqual([activeSprintId]);
    expect(batchResult.autoCreatedTags.map((t) => t.name)).toEqual(['3D-Druck', 'Schnell']);
    // Direct goal task auto-created a direct "Allgemein" milestone on the goal
    expect(batchResult.autoCreatedMilestones).toHaveLength(1);
    expect(batchResult.autoCreatedMilestones[0]?.title).toBe('Allgemein');

    const [t1, t2, tGoalDirect, tInbox] = batchResult.tasks;
    expect(t1?.projectId).toBe(project.id);
    expect(t1?.milestoneId).toBe(milestone.id);
    expect(t1?.activeSprintId).toBe(activeSprintId);
    expect(t1?.tags.map((x) => x.name).sort()).toEqual(['3D-Druck', 'Schnell']);
    expect(t2?.milestoneId).toBe(milestone.id);

    expect(tGoalDirect?.projectId).toBeNull();
    expect(tGoalDirect?.milestoneId).toBe(batchResult.autoCreatedMilestones[0]?.id);

    expect(tInbox?.projectId).toBeNull();
    expect(tInbox?.milestoneId).toBeNull();

    // Verify REST API sees everything identically
    const restItems = await request(app).get('/api/v1/work-items');
    expect(restItems.status).toBe(200);
    expect(restItems.body).toHaveLength(4);

    const restMilestones = await request(app).get('/api/v1/goals/milestones');
    expect(restMilestones.status).toBe(200);
    expect(restMilestones.body).toHaveLength(2);

    // Filter via MCP list_tasks by goalTitle -> finds both project tasks and direct goal task
    const goalTasks = parseMcpToolPayload<Array<{ title: string }>>(
      await callTool('list_tasks', { goalTitle: 'Werkstatt optimieren' })
    );
    expect(goalTasks.map((t) => t.title).sort()).toEqual([
      'HEPA-Filterhalter slicen',
      'M4-Gewindeeinsätze einschmelzen',
      'Werkstatt-Inventur direkt am Ziel',
    ]);

    // Update task -> mark done via statusCategory
    const updated = parseMcpToolPayload<{ id: string; columnId: string }>(
      await callTool('update_task', {
        id: t1!.id,
        statusCategory: 'done',
      })
    );
    const doneColRes = await request(app).get('/api/v1/workspace/columns');
    const doneCol = doneColRes.body.find((c: { category: string }) => c.category === 'done');
    expect(updated.columnId).toBe(doneCol.id);

    // Split task into fine-grained subtasks
    const splitRes = parseMcpToolPayload<{
      parent: { id: string; relations: Array<{ type: string }> };
      createdItems: Array<{ id: string; projectId: string | null; milestoneId: string | null }>;
    }>(
      await callTool('split_task', {
        taskId: t2!.id,
        subtasks: [{ title: 'Lötkolben auf 210°C vorheizen', size: 'XS' }, { title: '6 Einsätze setzen', size: 'XS' }],
      })
    );
    expect(splitRes.createdItems).toHaveLength(2);
    expect(splitRes.createdItems[0]?.projectId).toBe(project.id);
    expect(splitRes.createdItems[0]?.milestoneId).toBe(milestone.id);

    // Delete inbox task cleanly
    const delTaskRes = parseMcpToolPayload<{ ok: boolean }>(
      await callTool('delete_task', { id: tInbox!.id })
    );
    expect(delTaskRes.ok).toBe(true);

    db.close();
  });

  it('creates, updates, catches up overdue recurring sidequests, and manages ritual templates & occurrences', async () => {
    const { db, app } = createTestContext();
    const token = getRawSettings(db).apiToken;

    const callTool = async (name: string, args: unknown) => {
      const res = await request(app)
        .post('/mcp')
        .set('Authorization', `Bearer ${token}`)
        .send({ jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: args } });
      expect(res.status).toBe(200);
      return res.body;
    };

    // 1. Sidequests batch + overdue catch-up toggle + delete
    const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const sqBatch = parseMcpToolPayload<{
      createdCount: number;
      sidequests: Array<{ id: string; title: string }>;
    }>(
      await callTool('create_sidequests', {
        sidequests: [
          {
            title: 'Schreibtisch aufräumen',
            dueAt: threeDaysAgo,
            recurrence: { frequency: 'daily' },
          },
          {
            title: 'Paket zur Packstation bringen',
            notes: 'Abholcode 4821',
          },
        ],
      })
    );
    expect(sqBatch.createdCount).toBe(2);

    const updatedSq = parseMcpToolPayload<{ notes: string | null }>(
      await callTool('update_sidequest', {
        id: sqBatch.sidequests[1]!.id,
        notes: 'Abholcode 9999',
      })
    );
    expect(updatedSq.notes).toBe('Abholcode 9999');

    const toggled = parseMcpToolPayload<{
      sidequest: { status: string };
      nextSidequest: { dueAt: string } | null;
    }>(await callTool('toggle_sidequest_complete', { id: sqBatch.sidequests[0]!.id }));
    expect(toggled.sidequest.status).toBe('done');
    expect(toggled.nextSidequest).not.toBeNull();
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);
    expect(Date.parse(toggled.nextSidequest!.dueAt)).toBeGreaterThan(endOfToday.getTime());

    const listedSq = parseMcpToolPayload<Array<{ status: string }>>(
      await callTool('list_sidequests', { status: 'open' })
    );
    expect(listedSq).toHaveLength(2);

    parseMcpToolPayload(await callTool('delete_sidequest', { id: sqBatch.sidequests[1]!.id }));

    // 2. Ritual templates & occurrences
    const tpl = parseMcpToolPayload<{
      id: string;
      name: string;
      questions: Array<{ id: string; promptDe: string; promptEn: string }>;
    }>(
      await callTool('create_ritual_template', {
        type: 'daily',
        name: 'Fokus-Check-in',
        defaultDurationMinutes: 10,
        recurrence: { frequency: 'weekdays' },
        questions: [{ promptDe: 'Was ist heute das wichtigste Mikro-Ziel?' }],
      })
    );
    expect(tpl.questions[0]?.id).toBeTruthy();
    expect(tpl.questions[0]?.promptEn).toBe('Was ist heute das wichtigste Mikro-Ziel?');

    const updatedTpl = parseMcpToolPayload<{ defaultDurationMinutes: number }>(
      await callTool('update_ritual_template', {
        id: tpl.id,
        defaultDurationMinutes: 12,
      })
    );
    expect(updatedTpl.defaultDurationMinutes).toBe(12);

    const occ = parseMcpToolPayload<{
      id: string;
      templateId: string | null;
      durationMinutes: number;
      questionsSnapshot: Array<{ promptDe: string }>;
    }>(
      await callTool('create_ritual_occurrence', {
        templateName: 'Fokus-Check-in',
        scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
        notes: 'Direkt vor Arbeitsbeginn',
      })
    );
    expect(occ.templateId).toBe(tpl.id);
    expect(occ.durationMinutes).toBe(12);
    expect(occ.questionsSnapshot).toHaveLength(1);

    const updatedOcc = parseMcpToolPayload<{ status: string; notes: string | null }>(
      await callTool('update_ritual_occurrence', {
        id: occ.id,
        status: 'skipped',
        notes: 'Verschoben',
      })
    );
    expect(updatedOcc.status).toBe('skipped');

    const ritualsList = parseMcpToolPayload<{
      templates: Array<{ id: string }>;
      occurrences: Array<{ id: string }>;
    }>(await callTool('list_rituals', { occurrenceStatus: 'all' }));
    expect(ritualsList.templates.some((t) => t.id === tpl.id)).toBe(true);
    expect(ritualsList.occurrences.some((o) => o.id === occ.id)).toBe(true);

    parseMcpToolPayload(await callTool('delete_ritual_occurrence', { id: occ.id }));
    parseMcpToolPayload(await callTool('delete_ritual_template', { id: tpl.id }));

    // 3. Error handling: invalid tool args -> isError: true; unknown tool -> JSON-RPC -32602
    const invalidArgsRes = await callTool('create_goal', {});
    expect(invalidArgsRes.result.isError).toBe(true);
    expect(invalidArgsRes.result.content[0].text).toContain('Error:');

    const unknownToolRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${token}`)
      .send({
        jsonrpc: '2.0',
        id: 99,
        method: 'tools/call',
        params: { name: 'non_existent_tool', arguments: {} },
      });
    expect(unknownToolRes.status).toBe(200);
    expect(unknownToolRes.body.error.code).toBe(-32602);

    db.close();
  });
});
