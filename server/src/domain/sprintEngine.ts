import { randomUUID } from 'node:crypto';
import type {
  ColumnCategory,
  CompleteSprintPayload,
  CompleteSprintResult,
  FinalDisposition,
  MembershipAddedType,
  Sprint,
  SprintCapacitySummary,
  SprintCompletionPreview,
  SprintSummaryItemSnapshot,
  SprintSummarySnapshot,
  SprintTemplate,
  SprintWithDetails,
  WorkItemEnriched,
} from '@solo-sprints/shared';
import type { DbInstance } from '../db/database.js';
import {
  DEFAULT_SIZE_MINUTES,
  computeEffectiveMinutes,
  enrichWorkItems,
  getRawSettings,
  mapSprint,
  mapSprintTemplate,
  mapWorkItem,
  safeJsonParse,
} from '../db/mappers.js';
import { DomainError } from './errors.js';
import {
  discardFocusSessionInTx,
  finishFocusSessionInTx,
  getActiveFocusSession,
} from './focusEngine.js';

export function computeSprintCapacity(
  db: DbInstance,
  sprint: Sprint,
  items: WorkItemEnriched[]
): SprintCapacitySummary {
  const netBudgetMinutes = Math.max(0, sprint.budgetMinutes - sprint.bufferMinutes);
  let plannedMinutes = 0;
  let unestimatedCount = 0;

  for (const item of items) {
    if (item.effectiveMinutes === null) {
      unestimatedCount += 1;
    } else {
      plannedMinutes += item.effectiveMinutes;
    }
  }

  const timeRow = db
    .prepare('SELECT COALESCE(SUM(durationSeconds), 0) as totalSeconds FROM time_entries WHERE sprintId = ?')
    .get(sprint.id) as { totalSeconds: number };

  const remainingAvailableMinutes = Math.max(0, netBudgetMinutes - plannedMinutes);
  const overbookedMinutes = Math.max(0, plannedMinutes - netBudgetMinutes);

  return {
    budgetMinutes: sprint.budgetMinutes,
    bufferMinutes: sprint.bufferMinutes,
    netBudgetMinutes,
    plannedMinutes,
    remainingAvailableMinutes,
    overbookedMinutes,
    unestimatedCount,
    totalLoggedSeconds: Number(timeRow.totalSeconds || 0),
  };
}

export function getSprintWithDetails(db: DbInstance, sprintId: string): SprintWithDetails {
  const sprintRow = db
    .prepare('SELECT * FROM sprints WHERE id = ?')
    .get(sprintId) as Record<string, unknown> | undefined;
  if (!sprintRow) {
    throw new DomainError(404, 'SPRINT_NOT_FOUND', 'Sprint not found.');
  }
  const sprint = mapSprint(sprintRow);

  const itemRows = db
    .prepare(
      `SELECT wi.*
       FROM sprint_memberships sm
       JOIN work_items wi ON wi.id = sm.workItemId
       WHERE sm.sprintId = ? AND wi.archived = 0
       ORDER BY wi.columnOrder ASC, wi.backlogOrder ASC`
    )
    .all(sprintId) as Array<Record<string, unknown>>;

  const items = enrichWorkItems(db, itemRows.map(mapWorkItem));
  const capacity = computeSprintCapacity(db, sprint, items);

  return {
    ...sprint,
    items,
    capacity,
  };
}

export function startSprint(db: DbInstance, sprintId: string): Sprint {
  const tx = db.transaction(() => {
    const row = db
      .prepare('SELECT * FROM sprints WHERE id = ?')
      .get(sprintId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new DomainError(404, 'SPRINT_NOT_FOUND', 'Sprint not found.');
    }
    const sprint = mapSprint(row);
    if (sprint.status === 'active') return sprint;
    if (sprint.status === 'completed') {
      throw new DomainError(409, 'SPRINT_COMPLETED', 'Completed sprints cannot be restarted.');
    }

    const active = db
      .prepare("SELECT id FROM sprints WHERE status = 'active' AND id != ?")
      .get(sprintId);
    if (active) {
      throw new DomainError(
        409,
        'ACTIVE_SPRINT_EXISTS',
        'Another sprint is already active. Complete it before starting a new sprint.'
      );
    }

    const now = new Date().toISOString();
    db.prepare("UPDATE sprints SET status = 'active', updatedAt = ? WHERE id = ?").run(
      now,
      sprintId
    );
    return mapSprint(
      db.prepare('SELECT * FROM sprints WHERE id = ?').get(sprintId) as Record<string, unknown>
    );
  });

  return tx();
}

export function addWorkItemToSprint(
  db: DbInstance,
  sprintId: string,
  workItemId: string,
  addedType?: MembershipAddedType
): void {
  const sprintRow = db
    .prepare('SELECT * FROM sprints WHERE id = ?')
    .get(sprintId) as Record<string, unknown> | undefined;
  if (!sprintRow) {
    throw new DomainError(404, 'SPRINT_NOT_FOUND', 'Sprint not found.');
  }
  const sprint = mapSprint(sprintRow);
  if (sprint.status === 'completed') {
    throw new DomainError(409, 'SPRINT_COMPLETED', 'Cannot modify a completed sprint.');
  }

  const itemRow = db
    .prepare('SELECT * FROM work_items WHERE id = ?')
    .get(workItemId) as Record<string, unknown> | undefined;
  if (!itemRow) {
    throw new DomainError(404, 'WORK_ITEM_NOT_FOUND', 'Task not found.');
  }
  const item = mapWorkItem(itemRow);

  const settings = getRawSettings(db);
  const sizeMinutes = {
    ...DEFAULT_SIZE_MINUTES,
    ...safeJsonParse(settings?.sizeMinutesJson, {}),
  };
  const plannedMinutesSnapshot = computeEffectiveMinutes(item, sizeMinutes);
  const effectiveType: MembershipAddedType =
    addedType || (sprint.status === 'active' ? 'mid_sprint' : 'planned');

  const existing = db
    .prepare('SELECT id FROM sprint_memberships WHERE sprintId = ? AND workItemId = ?')
    .get(sprintId, workItemId);
  if (existing) return;

  db.prepare(
    `INSERT INTO sprint_memberships (
      id, sprintId, workItemId, addedAt, addedType, plannedMinutesSnapshot
    ) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    randomUUID(),
    sprintId,
    workItemId,
    new Date().toISOString(),
    effectiveType,
    plannedMinutesSnapshot
  );
}

export function removeWorkItemFromSprint(
  db: DbInstance,
  sprintId: string,
  workItemId: string
): void {
  const sprintRow = db
    .prepare('SELECT status FROM sprints WHERE id = ?')
    .get(sprintId) as { status: string } | undefined;
  if (!sprintRow) {
    throw new DomainError(404, 'SPRINT_NOT_FOUND', 'Sprint not found.');
  }
  if (sprintRow.status === 'completed') {
    throw new DomainError(409, 'SPRINT_COMPLETED', 'Cannot remove items from a completed sprint.');
  }
  db.prepare('DELETE FROM sprint_memberships WHERE sprintId = ? AND workItemId = ?').run(
    sprintId,
    workItemId
  );
}

export function getCompletionPreview(
  db: DbInstance,
  sprintId: string,
  now = new Date()
): SprintCompletionPreview {
  const details = getSprintWithDetails(db, sprintId);
  if (details.status === 'completed') {
    throw new DomainError(409, 'SPRINT_ALREADY_COMPLETED', 'Sprint is already completed.');
  }

  const colRows = db
    .prepare('SELECT id, category FROM workflow_columns')
    .all() as Array<{ id: string; category: ColumnCategory }>;
  const categoryByCol = new Map(colRows.map((c) => [c.id, c.category]));

  const completedItems: WorkItemEnriched[] = [];
  const openItems: WorkItemEnriched[] = [];
  for (const item of details.items) {
    if (categoryByCol.get(item.columnId) === 'done') {
      completedItems.push(item);
    } else {
      openItems.push(item);
    }
  }

  const plannedRows = db
    .prepare("SELECT * FROM sprints WHERE status = 'planned' ORDER BY startDate ASC")
    .all() as Array<Record<string, unknown>>;
  const templateRows = db
    .prepare('SELECT * FROM sprint_templates ORDER BY isDefault DESC, name ASC')
    .all() as Array<Record<string, unknown>>;

  const activeFocusSession = getActiveFocusSession(db, now);
  const isPastEndDate = Date.parse(details.endDate) <= now.getTime();

  return {
    sprint: details,
    activeFocusSession,
    completedItems,
    openItems,
    plannedNextSprints: plannedRows.map(mapSprint),
    templates: templateRows.map(mapSprintTemplate),
    totalLoggedSeconds: details.capacity.totalLoggedSeconds,
    isPastEndDate,
  };
}

export function completeSprint(
  db: DbInstance,
  sprintId: string,
  payload: CompleteSprintPayload,
  now = new Date()
): CompleteSprintResult {
  if (!payload.idempotencyKey?.trim()) {
    throw new DomainError(400, 'MISSING_IDEMPOTENCY_KEY', 'idempotencyKey is required.');
  }

  const tx = db.transaction((): CompleteSprintResult => {
    const sprintRow = db
      .prepare('SELECT * FROM sprints WHERE id = ?')
      .get(sprintId) as Record<string, unknown> | undefined;
    if (!sprintRow) {
      throw new DomainError(404, 'SPRINT_NOT_FOUND', 'Sprint not found.');
    }
    const sprint = mapSprint(sprintRow);

    // Idempotent replay handling!
    if (sprint.status === 'completed') {
      if (sprint.completionIdempotencyKey === payload.idempotencyKey && sprint.summarySnapshot) {
        const carriedNextRow = db
          .prepare(
            `SELECT s.* FROM sprints s
             JOIN sprint_memberships sm ON sm.sprintId = s.id
             WHERE sm.carriedOverFromSprintId = ?
             LIMIT 1`
          )
          .get(sprintId) as Record<string, unknown> | undefined;
        return {
          completedSprint: sprint,
          nextSprint: carriedNextRow ? mapSprint(carriedNextRow) : null,
          report: sprint.summarySnapshot,
          idempotentReplay: true,
        };
      }
      throw new DomainError(
        409,
        'SPRINT_ALREADY_COMPLETED',
        'This sprint has already been completed.'
      );
    }

    if (sprint.status !== 'active') {
      throw new DomainError(
        409,
        'SPRINT_NOT_ACTIVE',
        'Only an active sprint can be completed.'
      );
    }

    // Check active focus session
    const activeFocus = getActiveFocusSession(db, now);
    if (activeFocus) {
      if (!payload.activeFocusAction) {
        throw new DomainError(
          409,
          'ACTIVE_FOCUS_SESSION',
          'A focus session is currently running or paused. Resolve it before completing the sprint.',
          { activeFocusSession: activeFocus }
        );
      }
      if (payload.activeFocusAction === 'finish_and_book') {
        finishFocusSessionInTx(db, activeFocus.id, {
          idempotencyKey: `sprint-complete-${payload.idempotencyKey}`,
          now,
        });
      } else {
        discardFocusSessionInTx(db, activeFocus.id, now);
      }
    }

    const isoNow = now.toISOString();
    const decisionsMap = new Map(
      payload.carryoverDecisions.map((d) => [d.workItemId, d])
    );

    const memberRows = db
      .prepare(
        `SELECT sm.id as membershipId, sm.workItemId, sm.addedType, sm.plannedMinutesSnapshot,
                wi.title, wi.projectId, wi.columnId, wi.size, wi.remainingMinutes,
                p.name as projectName,
                wc.name as columnName, wc.category as columnCategory
         FROM sprint_memberships sm
         JOIN work_items wi ON wi.id = sm.workItemId
         JOIN workflow_columns wc ON wc.id = wi.columnId
         LEFT JOIN projects p ON p.id = wi.projectId
         WHERE sm.sprintId = ?
         ORDER BY wi.columnOrder ASC, wi.backlogOrder ASC`
      )
      .all(sprintId) as Array<{
      membershipId: string;
      workItemId: string;
      addedType: MembershipAddedType;
      plannedMinutesSnapshot: number | null;
      title: string;
      projectId: string | null;
      columnId: string;
      size: string | null;
      remainingMinutes: number | null;
      projectName: string | null;
      columnName: string;
      columnCategory: ColumnCategory;
    }>;

    // Logged seconds per work item specifically inside this sprint
    const timeRows = db
      .prepare(
        `SELECT workItemId, COALESCE(SUM(durationSeconds), 0) as totalSeconds
         FROM time_entries
         WHERE sprintId = ?
         GROUP BY workItemId`
      )
      .all(sprintId) as Array<{ workItemId: string; totalSeconds: number }>;
    const loggedMap = new Map(timeRows.map((r) => [r.workItemId, Number(r.totalSeconds)]));

    const carriedOverItems: Array<{
      workItemId: string;
      remainingMinutesOverride?: number | null;
    }> = [];
    const snapshotItems: SprintSummaryItemSnapshot[] = [];
    let completedCount = 0;
    let carriedOverCount = 0;
    let returnedToBacklogCount = 0;

    const updateMembershipStmt = db.prepare(
      `UPDATE sprint_memberships
       SET finalColumnId = ?, finalColumnName = ?, finalColumnCategory = ?,
           finalDisposition = ?, finalRemainingMinutes = ?
       WHERE id = ?`
    );

    for (const row of memberRows) {
      let disposition: FinalDisposition;
      let finalRemaining = row.remainingMinutes;

      if (row.columnCategory === 'done') {
        disposition = 'completed';
        completedCount += 1;
      } else {
        const decision = decisionsMap.get(row.workItemId);
        if (decision?.action === 'carry_over') {
          disposition = 'carried_over';
          carriedOverCount += 1;
          if (decision.remainingMinutesOverride !== undefined) {
            finalRemaining = decision.remainingMinutesOverride;
          }
          carriedOverItems.push({
            workItemId: row.workItemId,
            remainingMinutesOverride: decision.remainingMinutesOverride,
          });
        } else {
          disposition = 'returned_to_backlog';
          returnedToBacklogCount += 1;
        }
      }

      updateMembershipStmt.run(
        row.columnId,
        row.columnName,
        row.columnCategory,
        disposition,
        finalRemaining,
        row.membershipId
      );

      snapshotItems.push({
        workItemId: row.workItemId,
        title: row.title,
        projectId: row.projectId,
        projectName: row.projectName,
        addedType: row.addedType,
        plannedMinutesSnapshot: row.plannedMinutesSnapshot,
        finalColumnId: row.columnId,
        finalColumnName: row.columnName,
        finalColumnCategory: row.columnCategory,
        finalDisposition: disposition,
        finalRemainingMinutes: finalRemaining,
        loggedSecondsInSprint: loggedMap.get(row.workItemId) || 0,
      });
    }

    if (carriedOverItems.length > 0 && payload.nextSprint.mode === 'none') {
      throw new DomainError(
        400,
        'NEXT_SPRINT_REQUIRED',
        'A follow-up sprint is required when carrying open tasks over.'
      );
    }

    const totalSprintRow = db
      .prepare(
        'SELECT COALESCE(SUM(durationSeconds), 0) as totalSeconds FROM time_entries WHERE sprintId = ?'
      )
      .get(sprintId) as { totalSeconds: number };

    const snapshot: SprintSummarySnapshot = {
      sprintId,
      sprintName: sprint.name,
      goal: sprint.goal,
      goalAchieved: payload.goalAchieved ?? null,
      reviewNote: payload.reviewNote ?? null,
      startDate: sprint.startDate,
      endDate: sprint.endDate,
      completedAt: isoNow,
      budgetMinutes: sprint.budgetMinutes,
      bufferMinutes: sprint.bufferMinutes,
      completedCount,
      carriedOverCount,
      returnedToBacklogCount,
      totalLoggedSeconds: Number(totalSprintRow.totalSeconds || 0),
      items: snapshotItems,
    };

    // Complete current sprint FIRST so idx_single_active_sprint allows activating nextSprint
    db.prepare(
      `UPDATE sprints
       SET status = 'completed', completedAt = ?, reviewNote = ?, goalAchieved = ?,
           completionIdempotencyKey = ?, summarySnapshotJson = ?, updatedAt = ?
       WHERE id = ?`
    ).run(
      isoNow,
      payload.reviewNote ?? null,
      payload.goalAchieved === undefined || payload.goalAchieved === null
        ? null
        : payload.goalAchieved
          ? 1
          : 0,
      payload.idempotencyKey,
      JSON.stringify(snapshot),
      isoNow,
      sprintId
    );

    let nextSprint: Sprint | null = null;
    if (payload.nextSprint.mode === 'existing') {
      if (!payload.nextSprint.existingSprintId) {
        throw new DomainError(400, 'MISSING_NEXT_SPRINT_ID', 'existingSprintId is required.');
      }
      const existingRow = db
        .prepare('SELECT * FROM sprints WHERE id = ?')
        .get(payload.nextSprint.existingSprintId) as Record<string, unknown> | undefined;
      if (!existingRow) {
        throw new DomainError(404, 'NEXT_SPRINT_NOT_FOUND', 'Selected next sprint not found.');
      }
      if (String(existingRow.status) !== 'planned') {
        throw new DomainError(409, 'INVALID_NEXT_SPRINT', 'Next sprint must be planned.');
      }
      db.prepare("UPDATE sprints SET status = 'active', updatedAt = ? WHERE id = ?").run(
        isoNow,
        payload.nextSprint.existingSprintId
      );
      nextSprint = mapSprint(
        db
          .prepare('SELECT * FROM sprints WHERE id = ?')
          .get(payload.nextSprint.existingSprintId) as Record<string, unknown>
      );
    } else if (payload.nextSprint.mode === 'create') {
      let tpl: SprintTemplate | null = null;
      if (payload.nextSprint.templateId) {
        const tplRow = db
          .prepare('SELECT * FROM sprint_templates WHERE id = ?')
          .get(payload.nextSprint.templateId) as Record<string, unknown> | undefined;
        if (tplRow) tpl = mapSprintTemplate(tplRow);
      }
      const durationDays = tpl?.durationDays ?? 7;
      const startIso = payload.nextSprint.startDate || isoNow;
      const endIso =
        payload.nextSprint.endDate ||
        new Date(Date.parse(startIso) + durationDays * 86_400_000).toISOString();
      if (
        Number.isNaN(Date.parse(startIso)) ||
        Number.isNaN(Date.parse(endIso)) ||
        Date.parse(endIso) < Date.parse(startIso)
      ) {
        throw new DomainError(400, 'INVALID_SPRINT_DATES', 'End date must not be before start date.');
      }
      const budgetMinutes = payload.nextSprint.budgetMinutes ?? tpl?.budgetMinutes ?? 360;
      const bufferMinutes = payload.nextSprint.bufferMinutes ?? tpl?.bufferMinutes ?? 60;
      const nextId = randomUUID();
      const nextName =
        payload.nextSprint.name?.trim() ||
        `Sprint ${new Date(startIso).toLocaleDateString('de-DE')}`;

      db.prepare(
        `INSERT INTO sprints (
          id, name, goal, status, templateId, startDate, endDate, budgetMinutes, bufferMinutes, createdAt, updatedAt
        ) VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        nextId,
        nextName,
        payload.nextSprint.goal?.trim() || '',
        tpl?.id ?? null,
        startIso,
        endIso,
        budgetMinutes,
        bufferMinutes,
        isoNow,
        isoNow
      );
      nextSprint = mapSprint(
        db.prepare('SELECT * FROM sprints WHERE id = ?').get(nextId) as Record<string, unknown>
      );
    }

    // Carry over selected items preserving exact workItem.id, columnId, and existing time entries
    if (nextSprint && carriedOverItems.length > 0) {
      const settings = getRawSettings(db);
      const sizeMinutes = {
        ...DEFAULT_SIZE_MINUTES,
        ...safeJsonParse(settings?.sizeMinutesJson, {}),
      };

      for (const co of carriedOverItems) {
        if (co.remainingMinutesOverride !== undefined) {
          db.prepare('UPDATE work_items SET remainingMinutes = ?, updatedAt = ? WHERE id = ?').run(
            co.remainingMinutesOverride,
            isoNow,
            co.workItemId
          );
        }
        const wiRow = db
          .prepare('SELECT * FROM work_items WHERE id = ?')
          .get(co.workItemId) as Record<string, unknown>;
        const wi = mapWorkItem(wiRow);
        const plannedMins = computeEffectiveMinutes(wi, sizeMinutes);

        db.prepare(
          `INSERT INTO sprint_memberships (
            id, sprintId, workItemId, addedAt, addedType, plannedMinutesSnapshot, carriedOverFromSprintId
          ) VALUES (?, ?, ?, ?, 'carryover', ?, ?)`
        ).run(randomUUID(), nextSprint.id, co.workItemId, isoNow, plannedMins, sprintId);
      }
    }

    const completedSprint = mapSprint(
      db.prepare('SELECT * FROM sprints WHERE id = ?').get(sprintId) as Record<string, unknown>
    );

    return {
      completedSprint,
      nextSprint,
      report: snapshot,
      idempotentReplay: false,
    };
  });

  return tx();
}

export function getSprintReport(db: DbInstance, sprintId: string): SprintSummarySnapshot {
  const row = db
    .prepare('SELECT * FROM sprints WHERE id = ?')
    .get(sprintId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new DomainError(404, 'SPRINT_NOT_FOUND', 'Sprint not found.');
  }
  const sprint = mapSprint(row);
  if (sprint.status !== 'completed' || !sprint.summarySnapshot) {
    throw new DomainError(
      409,
      'SPRINT_NOT_COMPLETED',
      'Historical report is only available for completed sprints.'
    );
  }
  return sprint.summarySnapshot;
}
