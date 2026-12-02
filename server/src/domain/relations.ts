import { randomUUID } from 'node:crypto';
import type {
  ColumnCategory,
  RelationType,
  TaskRelation,
  TaskRelationView,
} from '@solo-sprints/shared';
import type { DbInstance } from '../db/database.js';
import { mapTaskRelation } from '../db/mappers.js';
import { DomainError } from './errors.js';

function wouldCreateCycle(
  db: DbInstance,
  sourceId: string,
  targetId: string,
  type: 'blocks' | 'subtask_of'
): boolean {
  // Adding edge sourceId -> targetId creates a cycle iff sourceId is already reachable from targetId.
  const rows = db
    .prepare('SELECT sourceId, targetId FROM task_relations WHERE type = ?')
    .all(type) as Array<{ sourceId: string; targetId: string }>;

  const adj = new Map<string, string[]>();
  for (const row of rows) {
    const list = adj.get(row.sourceId) || [];
    list.push(row.targetId);
    adj.set(row.sourceId, list);
  }

  const visited = new Set<string>();
  const stack = [targetId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === sourceId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const next = adj.get(current) || [];
    for (const n of next) {
      if (!visited.has(n)) stack.push(n);
    }
  }
  return false;
}

export function addRelation(
  db: DbInstance,
  sourceId: string,
  targetId: string,
  type: RelationType
): TaskRelation {
  if (sourceId === targetId) {
    throw new DomainError(400, 'SELF_RELATION', 'A task cannot relate to itself.');
  }

  const sourceExists = db.prepare('SELECT id FROM work_items WHERE id = ?').get(sourceId);
  const targetExists = db.prepare('SELECT id FROM work_items WHERE id = ?').get(targetId);
  if (!sourceExists || !targetExists) {
    throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', 'Source or target task does not exist.');
  }

  const existing = db
    .prepare(
      'SELECT * FROM task_relations WHERE sourceId = ? AND targetId = ? AND type = ?'
    )
    .get(sourceId, targetId, type) as Record<string, unknown> | undefined;
  if (existing) {
    throw new DomainError(409, 'RELATION_EXISTS', 'This relationship already exists.');
  }

  if (type === 'related_to') {
    const reverse = db
      .prepare(
        "SELECT id FROM task_relations WHERE sourceId = ? AND targetId = ? AND type = 'related_to'"
      )
      .get(targetId, sourceId);
    if (reverse) {
      throw new DomainError(409, 'RELATION_EXISTS', 'This related_to link already exists.');
    }
  }

  if (type === 'blocks' || type === 'subtask_of') {
    if (wouldCreateCycle(db, sourceId, targetId, type)) {
      throw new DomainError(
        409,
        'RELATION_CYCLE',
        `Adding "${type}" would create a dependency or hierarchy cycle.`
      );
    }
  }

  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO task_relations (id, sourceId, targetId, type, createdAt) VALUES (?, ?, ?, ?, ?)'
  ).run(id, sourceId, targetId, type, now);

  const created = db
    .prepare('SELECT * FROM task_relations WHERE id = ?')
    .get(id) as Record<string, unknown>;
  return mapTaskRelation(created);
}

export function removeRelation(db: DbInstance, relationId: string): void {
  const result = db.prepare('DELETE FROM task_relations WHERE id = ?').run(relationId);
  if (result.changes === 0) {
    throw new DomainError(404, 'RELATION_NOT_FOUND', 'Relationship not found.');
  }
}

export function getRelationsForWorkItem(
  db: DbInstance,
  workItemId: string
): TaskRelationView[] {
  const outgoing = db
    .prepare(
      `SELECT tr.*, wi.title as otherTitle, wi.columnId as otherColId,
              wc.name as otherColName, wc.category as otherColCategory
       FROM task_relations tr
       JOIN work_items wi ON wi.id = tr.targetId
       JOIN workflow_columns wc ON wc.id = wi.columnId
       WHERE tr.sourceId = ?
       ORDER BY tr.createdAt ASC`
    )
    .all(workItemId) as Array<Record<string, unknown>>;

  const incoming = db
    .prepare(
      `SELECT tr.*, wi.title as otherTitle, wi.columnId as otherColId,
              wc.name as otherColName, wc.category as otherColCategory
       FROM task_relations tr
       JOIN work_items wi ON wi.id = tr.sourceId
       JOIN workflow_columns wc ON wc.id = wi.columnId
       WHERE tr.targetId = ?
       ORDER BY tr.createdAt ASC`
    )
    .all(workItemId) as Array<Record<string, unknown>>;

  const mapRow = (
    r: Record<string, unknown>,
    direction: 'outgoing' | 'incoming'
  ): TaskRelationView => {
    const otherCat = r.otherColCategory as ColumnCategory;
    return {
      id: String(r.id),
      sourceId: String(r.sourceId),
      targetId: String(r.targetId),
      type: r.type as RelationType,
      direction,
      otherItemId: direction === 'outgoing' ? String(r.targetId) : String(r.sourceId),
      otherItemTitle: String(r.otherTitle),
      otherItemColumnId: String(r.otherColId),
      otherItemColumnName: String(r.otherColName),
      otherItemColumnCategory: otherCat,
      isResolved: otherCat === 'done',
      createdAt: String(r.createdAt),
    };
  };

  return [
    ...outgoing.map((r) => mapRow(r, 'outgoing')),
    ...incoming.map((r) => mapRow(r, 'incoming')),
  ];
}
