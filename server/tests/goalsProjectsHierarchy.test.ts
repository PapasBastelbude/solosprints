import Database from 'better-sqlite3';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../src/db/migrations.js';
import { createTestContext } from './testHelpers.js';

describe('Goals -> Projects -> Milestones Flexible Hierarchy', () => {
  it('migrates legacy v3 schema to v4 cleanly while preserving projects, goals, milestones, and task links', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');

    const now = '2026-11-23T12:00:00.000Z';
    db.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        appliedAt TEXT NOT NULL
      );
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        color TEXT NOT NULL DEFAULT '#3b82f6',
        icon TEXT,
        archived INTEGER NOT NULL DEFAULT 0,
        sortOrder INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE TABLE workflow_columns (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL CHECK (category IN ('open', 'in_progress', 'done')),
        color TEXT NOT NULL DEFAULT '#64748b',
        sortOrder INTEGER NOT NULL DEFAULT 0,
        wipLimit INTEGER,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE TABLE goals (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT,
        projectId TEXT REFERENCES projects(id) ON DELETE SET NULL,
        targetDate TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'achieved', 'archived')),
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE TABLE milestones (
        id TEXT PRIMARY KEY,
        goalId TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT,
        targetDate TEXT,
        completedAt TEXT,
        sortOrder INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE TABLE work_items (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT,
        acceptanceCriteria TEXT,
        projectId TEXT REFERENCES projects(id) ON DELETE SET NULL,
        columnId TEXT NOT NULL REFERENCES workflow_columns(id),
        size TEXT,
        complexity TEXT,
        remainingMinutes INTEGER,
        dueDate TEXT,
        externalDependency TEXT,
        externalDependencyDate TEXT,
        needsRefinement INTEGER NOT NULL DEFAULT 0,
        pinnedForToday INTEGER NOT NULL DEFAULT 0,
        milestoneId TEXT REFERENCES milestones(id) ON DELETE SET NULL,
        backlogOrder INTEGER NOT NULL DEFAULT 0,
        columnOrder INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
    `);

    db.prepare('INSERT INTO schema_migrations VALUES (1, ?, ?), (2, ?, ?), (3, ?, ?)').run(
      'initial_schema',
      now,
      'ui_colors_and_daily_rename',
      now,
      'google_calendar_sync',
      now
    );

    db.prepare(
      'INSERT INTO workflow_columns (id, name, category, sortOrder, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)'
    ).run('col-open', 'To Do', 'open', now, now);

    db.prepare(
      'INSERT INTO projects (id, name, createdAt, updatedAt) VALUES (?, ?, ?, ?), (?, ?, ?, ?)'
    ).run('p1', '3D-Druck', now, now, 'p2', 'Eigenständig', now, now);

    db.prepare(
      'INSERT INTO goals (id, title, projectId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?), (?, ?, NULL, ?, ?)'
    ).run('g1', 'Bahnhof bauen', 'p1', now, now, 'g2', 'Fitness', now, now);

    db.prepare(
      'INSERT INTO milestones (id, goalId, title, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)'
    ).run('m1', 'g1', 'Bahnsteig V1', now, now);

    db.prepare(
      'INSERT INTO work_items (id, title, projectId, columnId, milestoneId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run('t1', 'Testdruck starten', 'p1', 'col-open', 'm1', now, now);

    runMigrations(db);

    const mig4 = db.prepare('SELECT version FROM schema_migrations WHERE version = 4').get() as
      | { version: number }
      | undefined;
    expect(mig4?.version).toBe(4);

    const p1 = db.prepare('SELECT goalId FROM projects WHERE id = ?').get('p1') as {
      goalId: string | null;
    };
    const p2 = db.prepare('SELECT goalId FROM projects WHERE id = ?').get('p2') as {
      goalId: string | null;
    };
    expect(p1.goalId).toBe('g1');
    expect(p2.goalId).toBeNull();

    const g1Legacy = db.prepare('SELECT projectId FROM goals WHERE id = ?').get('g1') as {
      projectId: string | null;
    };
    expect(g1Legacy.projectId).toBeNull();

    const m1 = db.prepare('SELECT goalId, projectId FROM milestones WHERE id = ?').get('m1') as {
      goalId: string | null;
      projectId: string | null;
    };
    expect(m1).toEqual({ goalId: 'g1', projectId: null });

    const t1 = db.prepare('SELECT milestoneId FROM work_items WHERE id = ?').get('t1') as {
      milestoneId: string | null;
    };
    expect(t1.milestoneId).toBe('m1');

    // New schema accepts project-only milestones and rejects invalid dual/empty parents
    db.prepare(
      'INSERT INTO milestones (id, goalId, projectId, title, createdAt, updatedAt) VALUES (?, NULL, ?, ?, ?, ?)'
    ).run('m2', 'p1', 'Projekt-Meilenstein', now, now);

    expect(() =>
      db
        .prepare(
          'INSERT INTO milestones (id, goalId, projectId, title, createdAt, updatedAt) VALUES (?, NULL, NULL, ?, ?, ?)'
        )
        .run('m-bad-1', 'Neither', now, now)
    ).toThrow();

    expect(() =>
      db
        .prepare(
          'INSERT INTO milestones (id, goalId, projectId, title, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run('m-bad-2', 'g1', 'p1', 'Both', now, now)
    ).toThrow();

    expect(db.pragma('foreign_key_check')).toEqual([]);
  });

  it('supports Goals -> Projects -> Milestones + direct Goal Milestones, reparenting, and safe goal deletion', async () => {
    const { app } = createTestContext();

    const cols = (await request(app).get('/api/v1/workspace/columns')).body as Array<{
      id: string;
      category: string;
    }>;
    const openCol = cols.find((c) => c.category === 'open')!;
    const doneCol = cols.find((c) => c.category === 'done')!;

    const g1Res = await request(app).post('/api/v1/goals').send({ title: 'Hausbau' });
    const g2Res = await request(app).post('/api/v1/goals').send({ title: 'Urlaub' });
    expect(g1Res.status).toBe(201);
    const g1 = g1Res.body;
    const g2 = g2Res.body;

    const pLinked = (
      await request(app)
        .post('/api/v1/workspace/projects')
        .send({ name: 'Elektrik', color: '#f59e0b', goalId: g1.id })
    ).body;
    expect(pLinked.goalId).toBe(g1.id);

    const pStandalone = (
      await request(app)
        .post('/api/v1/workspace/projects')
        .send({ name: 'Steuer', color: '#2563eb' })
    ).body;
    expect(pStandalone.goalId).toBeNull();

    // Validation on milestone parent XOR rule
    const badNone = await request(app)
      .post('/api/v1/goals/milestones')
      .send({ title: 'Ohne Parent' });
    expect(badNone.status).toBe(400);

    const badBoth = await request(app)
      .post('/api/v1/goals/milestones')
      .send({ title: 'Beide', goalId: g1.id, projectId: pLinked.id });
    expect(badBoth.status).toBe(400);

    const pmRes = await request(app)
      .post('/api/v1/goals/milestones')
      .send({ projectId: pLinked.id, title: 'Schaltschrank fertig' });
    expect(pmRes.status).toBe(201);
    const pm = pmRes.body;
    expect(pm.projectId).toBe(pLinked.id);
    expect(pm.goalId).toBeNull();

    const gmRes = await request(app)
      .post('/api/v1/goals/milestones')
      .send({ goalId: g1.id, title: 'Bauabnahme' });
    expect(gmRes.status).toBe(201);
    const gm = gmRes.body;
    expect(gm.goalId).toBe(g1.id);
    expect(gm.projectId).toBeNull();

    // Assign tasks to both milestones and check progress counts
    await request(app).post('/api/v1/work-items').send({
      title: 'Kabel ziehen',
      projectId: pLinked.id,
      columnId: openCol.id,
      milestoneId: pm.id,
    });
    await request(app).post('/api/v1/work-items').send({
      title: 'Sicherungen setzen',
      projectId: pLinked.id,
      columnId: doneCol.id,
      milestoneId: pm.id,
    });
    await request(app).post('/api/v1/work-items').send({
      title: 'Protokoll unterschreiben',
      columnId: doneCol.id,
      milestoneId: gm.id,
    });

    const goalsList = (await request(app).get('/api/v1/goals')).body as Array<{
      id: string;
      milestones: Array<{ id: string; totalTasks: number; completedTasks: number }>;
    }>;
    const g1View = goalsList.find((g) => g.id === g1.id)!;
    // Goal view contains only direct goal milestones, not project milestones
    expect(g1View.milestones.map((m) => m.id)).toEqual([gm.id]);
    expect(g1View.milestones[0].completedTasks).toBe(1);

    const allMs = (await request(app).get('/api/v1/goals/milestones')).body as Array<{
      id: string;
      goalId: string | null;
      projectId: string | null;
      totalTasks: number;
      completedTasks: number;
    }>;
    const pmStats = allMs.find((m) => m.id === pm.id)!;
    expect(pmStats.totalTasks).toBe(2);
    expect(pmStats.completedTasks).toBe(1);

    // Reparent milestone between project and goal cleanly
    const moveToGoal = await request(app)
      .patch(`/api/v1/goals/milestones/${pm.id}`)
      .send({ goalId: g2.id });
    expect(moveToGoal.status).toBe(200);
    expect(moveToGoal.body.goalId).toBe(g2.id);
    expect(moveToGoal.body.projectId).toBeNull();

    const moveBackToProj = await request(app)
      .patch(`/api/v1/goals/milestones/${pm.id}`)
      .send({ projectId: pLinked.id });
    expect(moveBackToProj.status).toBe(200);
    expect(moveBackToProj.body.projectId).toBe(pLinked.id);
    expect(moveBackToProj.body.goalId).toBeNull();

    const linkProj = await request(app)
      .patch(`/api/v1/workspace/projects/${pStandalone.id}`)
      .send({ goalId: g1.id });
    expect(linkProj.status).toBe(200);
    expect(linkProj.body.goalId).toBe(g1.id);

    // Deleting G1 leaves linked projects + project milestones intact (goalId becomes null) while cascading GM1
    const delG1 = await request(app).delete(`/api/v1/goals/${g1.id}`);
    expect(delG1.status).toBe(200);

    const projectsAfter = (await request(app).get('/api/v1/workspace/projects')).body as Array<{
      id: string;
      goalId: string | null;
    }>;
    const survivedProj = projectsAfter.find((p) => p.id === pLinked.id);
    const survivedProj2 = projectsAfter.find((p) => p.id === pStandalone.id);
    expect(survivedProj).toBeTruthy();
    expect(survivedProj!.goalId).toBeNull();
    expect(survivedProj2).toBeTruthy();
    expect(survivedProj2!.goalId).toBeNull();

    const msAfter = (await request(app).get('/api/v1/goals/milestones')).body as Array<{
      id: string;
    }>;
    expect(msAfter.map((m) => m.id)).toEqual([pm.id]);
  });

  it('preserves new hierarchy on export/import and imports legacy pre-v4 backups', async () => {
    const ctxA = createTestContext();
    const g = (await request(ctxA.app).post('/api/v1/goals').send({ title: 'Strategie' })).body;
    const p = (
      await request(ctxA.app)
        .post('/api/v1/workspace/projects')
        .send({ name: 'App', goalId: g.id })
    ).body;
    await request(ctxA.app)
      .post('/api/v1/goals/milestones')
      .send({ projectId: p.id, title: 'Beta' });
    await request(ctxA.app)
      .post('/api/v1/goals/milestones')
      .send({ goalId: g.id, title: 'Launch' });

    const exported = (await request(ctxA.app).get('/api/v1/export')).body;
    expect(exported.projects[0].goalId).toBe(g.id);

    const ctxB = createTestContext();
    const impRes = await request(ctxB.app).post('/api/v1/import').send(exported);
    expect(impRes.status).toBe(200);
    expect(impRes.body.valid).toBe(true);

    const bProjects = (await request(ctxB.app).get('/api/v1/workspace/projects')).body;
    const bMilestones = (await request(ctxB.app).get('/api/v1/goals/milestones')).body;
    expect(bProjects[0].goalId).toBe(g.id);
    expect(bMilestones.find((m: { title: string }) => m.title === 'Beta').projectId).toBe(p.id);
    expect(bMilestones.find((m: { title: string }) => m.title === 'Launch').goalId).toBe(g.id);

    // Simulate legacy backup (v1–v3 format: goal.projectId set, no project.goalId, no milestone.projectId)
    const legacy = structuredClone(exported);
    delete legacy.projects[0].goalId;
    legacy.goals[0].projectId = p.id;
    legacy.milestones = legacy.milestones.map((m: { id: string; title: string; createdAt: string; updatedAt: string }) => ({
      ...m,
      goalId: g.id,
      projectId: undefined,
    }));

    const ctxC = createTestContext();
    const legacyImp = await request(ctxC.app).post('/api/v1/import').send(legacy);
    expect(legacyImp.status).toBe(200);
    expect(legacyImp.body.valid).toBe(true);

    const cProjects = (await request(ctxC.app).get('/api/v1/workspace/projects')).body;
    expect(cProjects[0].goalId).toBe(g.id);
  });

  it('supports milestone assignment in quick-capture and combined project + milestone filtering on work-items', async () => {
    const { app } = createTestContext();

    const g = (await request(app).post('/api/v1/goals').send({ title: 'Release' })).body;
    const pA = (
      await request(app)
        .post('/api/v1/workspace/projects')
        .send({ name: 'Backend', goalId: g.id })
    ).body;
    const pB = (
      await request(app)
        .post('/api/v1/workspace/projects')
        .send({ name: 'Frontend', goalId: g.id })
    ).body;

    const pmA = (
      await request(app)
        .post('/api/v1/goals/milestones')
        .send({ projectId: pA.id, title: 'API V1' })
    ).body;
    const gm = (
      await request(app)
        .post('/api/v1/goals/milestones')
        .send({ goalId: g.id, title: 'Go-Live' })
    ).body;

    // Missing milestone returns 404
    const missingRes = await request(app)
      .post('/api/v1/work-items/quick-capture')
      .send({ title: 'Invalid', milestoneId: 'does-not-exist' });
    expect(missingRes.status).toBe(404);

    // Quick-capture with a project milestone inherits projectId when omitted
    const qcProjMs = await request(app)
      .post('/api/v1/work-items/quick-capture')
      .send({ title: 'Endpunkt bauen', milestoneId: pmA.id, pinnedForToday: true });
    expect(qcProjMs.status).toBe(201);
    expect(qcProjMs.body.milestoneId).toBe(pmA.id);
    expect(qcProjMs.body.projectId).toBe(pA.id);
    expect(qcProjMs.body.needsRefinement).toBe(false);

    // Quick-capture on project B assigned to direct Goal Milestone
    const qcGoalMs = await request(app)
      .post('/api/v1/work-items/quick-capture')
      .send({ title: 'UI Polish', projectId: pB.id, milestoneId: gm.id });
    expect(qcGoalMs.status).toBe(201);
    expect(qcGoalMs.body.milestoneId).toBe(gm.id);
    expect(qcGoalMs.body.projectId).toBe(pB.id);

    // Quick-capture without milestone
    const qcNoMs = await request(app)
      .post('/api/v1/work-items/quick-capture')
      .send({ title: 'Sonstiges', projectId: pA.id });
    expect(qcNoMs.status).toBe(201);
    expect(qcNoMs.body.milestoneId).toBeNull();

    // Filter by milestone only
    const onlyGm = (await request(app).get(`/api/v1/work-items?milestoneId=${gm.id}`)).body as Array<{
      id: string;
    }>;
    expect(onlyGm.map((i) => i.id)).toEqual([qcGoalMs.body.id]);

    // Filter by no milestone
    const noMs = (await request(app).get('/api/v1/work-items?milestoneId=__none__')).body as Array<{
      id: string;
    }>;
    expect(noMs.map((i) => i.id)).toEqual([qcNoMs.body.id]);

    // Combined filter: project A + milestone pmA vs project B + milestone pmA (empty)
    const comboHit = (
      await request(app).get(`/api/v1/work-items?projectId=${pA.id}&milestoneId=${pmA.id}`)
    ).body as Array<{ id: string }>;
    expect(comboHit.map((i) => i.id)).toEqual([qcProjMs.body.id]);

    const comboMiss = (
      await request(app).get(`/api/v1/work-items?projectId=${pB.id}&milestoneId=${pmA.id}`)
    ).body as Array<{ id: string }>;
    expect(comboMiss).toHaveLength(0);
  });
});
