import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createTestContext } from './testHelpers.js';

describe('Task Relations & Workflow Column Operations', () => {
  it('blocks self-reference and transitive cycles on blocks and subtask_of, shows inverse relations, and preserves resolved blockers', async () => {
    const { app } = createTestContext();

    const a = (await request(app).post('/api/v1/work-items').send({ title: 'Task A' })).body;
    const b = (await request(app).post('/api/v1/work-items').send({ title: 'Task B' })).body;
    const c = (await request(app).post('/api/v1/work-items').send({ title: 'Task C' })).body;

    // Self-relation rejected
    const selfRes = await request(app)
      .post(`/api/v1/work-items/${a.id}/relations`)
      .send({ targetId: a.id, type: 'blocks' });
    expect(selfRes.status).toBe(400);

    // A blocks B, B blocks C -> C blocks A must fail with 409 RELATION_CYCLE!
    expect(
      (
        await request(app)
          .post(`/api/v1/work-items/${a.id}/relations`)
          .send({ targetId: b.id, type: 'blocks' })
      ).status
    ).toBe(201);
    expect(
      (
        await request(app)
          .post(`/api/v1/work-items/${b.id}/relations`)
          .send({ targetId: c.id, type: 'blocks' })
      ).status
    ).toBe(201);

    const cycleRes = await request(app)
      .post(`/api/v1/work-items/${c.id}/relations`)
      .send({ targetId: a.id, type: 'blocks' });
    expect(cycleRes.status).toBe(409);
    expect(cycleRes.body.error).toBe('RELATION_CYCLE');

    // subtask_of cycle check
    await request(app)
      .post(`/api/v1/work-items/${a.id}/relations`)
      .send({ targetId: b.id, type: 'subtask_of' });
    const subCycle = await request(app)
      .post(`/api/v1/work-items/${b.id}/relations`)
      .send({ targetId: a.id, type: 'subtask_of' });
    expect(subCycle.status).toBe(409);

    // Check inverse relation on B shows A blocks B (currently unresolved)
    let detailB = (await request(app).get(`/api/v1/work-items/${b.id}`)).body;
    const incomingBlock = detailB.relations.find(
      (r: { type: string; direction: string }) => r.type === 'blocks' && r.direction === 'incoming'
    );
    expect(incomingBlock).toBeDefined();
    expect(incomingBlock.otherItemId).toBe(a.id);
    expect(incomingBlock.isResolved).toBe(false);
    expect(detailB.hasActiveBlocker).toBe(true);

    // Move blocker A to Done -> blocker remains visible in B's history as isResolved = true, hasActiveBlocker = false
    const cols = (await request(app).get('/api/v1/workspace/columns')).body as Array<{
      id: string;
      category: string;
    }>;
    const doneCol = cols.find((col) => col.category === 'done')!;
    await request(app).patch(`/api/v1/work-items/${a.id}/move`).send({ columnId: doneCol.id });

    detailB = (await request(app).get(`/api/v1/work-items/${b.id}`)).body;
    const resolvedBlock = detailB.relations.find(
      (r: { type: string; direction: string }) => r.type === 'blocks' && r.direction === 'incoming'
    );
    expect(resolvedBlock).toBeDefined();
    expect(resolvedBlock.isResolved).toBe(true);
    expect(detailB.hasActiveBlocker).toBe(false);
  });

  it('requires targetColumnId when deleting an occupied column and migrates tasks atomically', async () => {
    const { app } = createTestContext();

    const customCol = (
      await request(app)
        .post('/api/v1/workspace/columns')
        .send({ name: 'Review', category: 'in_progress' })
    ).body;

    const cols = (await request(app).get('/api/v1/workspace/columns')).body as Array<{
      id: string;
      category: string;
    }>;
    const openCol = cols.find((c) => c.category === 'open')!;

    const task = (
      await request(app)
        .post('/api/v1/work-items')
        .send({ title: 'Occupied Task', columnId: customCol.id })
    ).body;

    // Deleting without targetColumnId must fail with 409
    const failDel = await request(app).delete(`/api/v1/workspace/columns/${customCol.id}`);
    expect(failDel.status).toBe(409);

    // Deleting with targetColumnId migrates task cleanly
    const okDel = await request(app)
      .delete(`/api/v1/workspace/columns/${customCol.id}`)
      .send({ targetColumnId: openCol.id });
    expect(okDel.status).toBe(200);
    expect(okDel.body.migratedTasks).toBe(1);

    const movedTask = (await request(app).get(`/api/v1/work-items/${task.id}`)).body;
    expect(movedTask.columnId).toBe(openCol.id);
  });

  it('splits a task into subtasks keeping parent relation or archiving parent and swapping sprint membership', async () => {
    const { app } = createTestContext();

    const proj = (
      await request(app).post('/api/v1/workspace/projects').send({ name: '3D-Druck' })
    ).body;
    const tag = (await request(app).post('/api/v1/workspace/tags').send({ name: 'CAD' })).body;

    const parentKeep = (
      await request(app)
        .post('/api/v1/work-items')
        .send({
          title: 'Großes Druckprojekt',
          projectId: proj.id,
          needsRefinement: true,
          tagIds: [tag.id],
        })
    ).body;

    const splitKeep = await request(app)
      .post(`/api/v1/work-items/${parentKeep.id}/split`)
      .send({
        parentAction: 'keep_as_parent',
        subtasks: [
          { title: 'Teil 1: CAD-Skizze', size: 'S' },
          { title: 'Teil 2: Testdruck', size: 'M' },
        ],
      });
    expect(splitKeep.status).toBe(201);
    expect(splitKeep.body.parent.needsRefinement).toBe(false);
    expect(splitKeep.body.createdItems).toHaveLength(2);
    expect(splitKeep.body.createdItems[0].projectId).toBe(proj.id);
    expect(splitKeep.body.createdItems[0].tags.map((t: { id: string }) => t.id)).toEqual([tag.id]);
    expect(
      splitKeep.body.createdItems[0].relations.some(
        (r: { type: string; otherItemId: string; direction: string }) =>
          r.type === 'subtask_of' && r.direction === 'outgoing' && r.otherItemId === parentKeep.id
      )
    ).toBe(true);

    // Archive parent & swap active sprint membership
    const sprint = (
      await request(app)
        .post('/api/v1/sprints')
        .send({
          name: 'Split Sprint',
          startDate: '2026-11-20T00:00:00.000Z',
          endDate: '2026-11-27T00:00:00.000Z',
          budgetMinutes: 360,
          bufferMinutes: 60,
          startImmediately: true,
        })
    ).body;

    const parentArchive = (
      await request(app)
        .post('/api/v1/work-items')
        .send({ title: 'Zu großes Sprint-Ticket', projectId: proj.id, needsRefinement: true })
    ).body;
    await request(app)
      .post(`/api/v1/sprints/${sprint.id}/items`)
      .send({ workItemId: parentArchive.id });

    const splitArch = await request(app)
      .post(`/api/v1/work-items/${parentArchive.id}/split`)
      .send({
        parentAction: 'archive_parent',
        subtasks: [
          { title: 'Sub A', size: 'XS' },
          { title: 'Sub B', size: 'S' },
        ],
      });
    expect(splitArch.status).toBe(201);
    expect(splitArch.body.parent.archived).toBe(true);

    const sprintAfter = (await request(app).get(`/api/v1/sprints/${sprint.id}`)).body;
    const sprintItemTitles = sprintAfter.items.map((i: { title: string }) => i.title);
    expect(sprintItemTitles).not.toContain('Zu großes Sprint-Ticket');
    expect(sprintItemTitles).toContain('Sub A');
    expect(sprintItemTitles).toContain('Sub B');
  });
});
