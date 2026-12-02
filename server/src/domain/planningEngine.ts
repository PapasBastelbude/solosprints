import type {
  ColumnCategory,
  Language,
  PlanningCandidateItem,
  PlanningProposal,
  PlanningSuggestedPick,
} from '@solo-sprints/shared';
import type { DbInstance } from '../db/database.js';
import { enrichWorkItems, getRawSettings, mapSprint, mapWorkItem } from '../db/mappers.js';
import { DomainError } from './errors.js';
import { callGeminiPlanning } from './geminiPlanner.js';
import { addWorkItemToSprint, getSprintWithDetails } from './sprintEngine.js';

export interface CandidateBuckets {
  sprintEndDate: string;
  netBudgetMinutes: number;
  alreadyCommittedMinutes: number;
  remainingAvailableMinutes: number;
  eligible: PlanningCandidateItem[];
  unestimated: PlanningCandidateItem[];
  needsRefinement: PlanningCandidateItem[];
  excluded: Array<PlanningCandidateItem & { exclusionReason: string }>;
}

export function buildPlanningCandidates(
  db: DbInstance,
  sprintId: string,
  language: Language = 'de'
): CandidateBuckets {
  const details = getSprintWithDetails(db, sprintId);
  const netBudgetMinutes = details.capacity.netBudgetMinutes;
  const alreadyCommittedMinutes = details.capacity.plannedMinutes;
  const remainingAvailableMinutes = Math.max(0, netBudgetMinutes - alreadyCommittedMinutes);

  const memberSet = new Set(details.items.map((i) => i.id));

  // Get backlog items not archived, not done, and not already in this sprint
  const colRows = db
    .prepare('SELECT id, category FROM workflow_columns')
    .all() as Array<{ id: string; category: ColumnCategory }>;
  const colCategory = new Map(colRows.map((c) => [c.id, c.category]));

  const allItemRows = db
    .prepare(
      'SELECT * FROM work_items WHERE archived = 0 ORDER BY backlogOrder ASC, createdAt ASC'
    )
    .all() as Array<Record<string, unknown>>;

  const candidateWorkItems = allItemRows
    .map(mapWorkItem)
    .filter((wi) => !memberSet.has(wi.id) && colCategory.get(wi.columnId) !== 'done');

  const enriched = enrichWorkItems(db, candidateWorkItems);

  // Active internal blockers lookup with blocker title
  const blockerRows = db
    .prepare(
      `SELECT tr.targetId as blockedId, wi.title as blockerTitle, wc.category as blockerCat
       FROM task_relations tr
       JOIN work_items wi ON wi.id = tr.sourceId
       JOIN workflow_columns wc ON wc.id = wi.columnId
       WHERE tr.type = 'blocks' AND wi.archived = 0`
    )
    .all() as Array<{ blockedId: string; blockerTitle: string; blockerCat: ColumnCategory }>;

  const activeBlockersByTarget = new Map<string, string[]>();
  for (const b of blockerRows) {
    if (b.blockerCat !== 'done') {
      const list = activeBlockersByTarget.get(b.blockedId) || [];
      list.push(b.blockerTitle);
      activeBlockersByTarget.set(b.blockedId, list);
    }
  }

  const eligible: PlanningCandidateItem[] = [];
  const unestimated: PlanningCandidateItem[] = [];
  const needsRefinement: PlanningCandidateItem[] = [];
  const excluded: Array<PlanningCandidateItem & { exclusionReason: string }> = [];

  const sprintEndMs = Date.parse(details.endDate);

  enriched.forEach((wi, index) => {
    const candidate: PlanningCandidateItem = {
      workItem: wi,
      effectiveMinutes: wi.effectiveMinutes,
      priorityRank: index + 1,
    };

    const activeBlockers = activeBlockersByTarget.get(wi.id) || [];
    if (activeBlockers.length > 0) {
      excluded.push({
        ...candidate,
        exclusionReason:
          language === 'de'
            ? `Blockiert durch: ${activeBlockers.join(', ')}`
            : `Blocked by: ${activeBlockers.join(', ')}`,
      });
      return;
    }

    if (wi.externalDependency && wi.externalDependency.trim().length > 0) {
      const depDateMs = wi.externalDependencyDate
        ? Date.parse(wi.externalDependencyDate)
        : Number.NaN;
      if (!wi.externalDependencyDate || Number.isNaN(depDateMs) || depDateMs > sprintEndMs) {
        excluded.push({
          ...candidate,
          exclusionReason:
            language === 'de'
              ? `Externe Abhängigkeit (${wi.externalDependency})${
                  wi.externalDependencyDate ? ` nach Sprintende` : ' ohne Freigabetermin'
                }`
              : `External dependency (${wi.externalDependency})${
                  wi.externalDependencyDate ? ` after sprint end` : ' without release date'
                }`,
        });
        return;
      }
    }

    if (wi.needsRefinement) {
      needsRefinement.push({
        ...candidate,
        reason:
          language === 'de'
            ? 'Refinement erforderlich vor Einplanung'
            : 'Needs refinement before sprint commitment',
      });
      return;
    }

    if (wi.effectiveMinutes === null) {
      unestimated.push({
        ...candidate,
        reason:
          language === 'de'
            ? 'Ungeschätzt (kein Zeitwert / Restaufwand)'
            : 'Unestimated (no size or remaining time)',
      });
      return;
    }

    eligible.push(candidate);
  });

  return {
    sprintEndDate: details.endDate,
    netBudgetMinutes,
    alreadyCommittedMinutes,
    remainingAvailableMinutes,
    eligible,
    unestimated,
    needsRefinement,
    excluded,
  };
}

function deterministicSelect(
  eligible: PlanningCandidateItem[],
  availableMinutes: number,
  language: Language
): { picks: PlanningSuggestedPick[]; totalMinutes: number } {
  // Sort by dueDate urgency (if within 14d), then backlog priorityRank
  const sorted = [...eligible].sort((a, b) => {
    const dueA = a.workItem.dueDate ? Date.parse(a.workItem.dueDate) : Number.POSITIVE_INFINITY;
    const dueB = b.workItem.dueDate ? Date.parse(b.workItem.dueDate) : Number.POSITIVE_INFINITY;
    if (dueA !== dueB && (Number.isFinite(dueA) || Number.isFinite(dueB))) {
      // Only let due dates outrank significantly if actually due soon
      return dueA - dueB;
    }
    return a.priorityRank - b.priorityRank;
  });

  const picks: PlanningSuggestedPick[] = [];
  let used = 0;

  for (const cand of sorted) {
    const mins = cand.effectiveMinutes ?? 0;
    if (used + mins <= availableMinutes) {
      used += mins;
      picks.push({
        workItemId: cand.workItem.id,
        title: cand.workItem.title,
        effectiveMinutes: mins,
        rationale:
          language === 'de'
            ? `Priorität #${cand.priorityRank}, passt in Restbudget (${mins} Min)`
            : `Priority #${cand.priorityRank}, fits remaining budget (${mins} min)`,
      });
    }
  }

  return { picks, totalMinutes: used };
}

export async function generatePlanningProposal(
  db: DbInstance,
  sprintId: string,
  options: {
    useAi?: boolean;
    language?: Language;
    envGeminiKey?: string | null;
    envGeminiModel?: string;
    fetchFn?: typeof fetch;
  } = {}
): Promise<PlanningProposal> {
  const sprintRow = db
    .prepare('SELECT * FROM sprints WHERE id = ?')
    .get(sprintId) as Record<string, unknown> | undefined;
  if (!sprintRow) {
    throw new DomainError(404, 'SPRINT_NOT_FOUND', 'Sprint not found.');
  }
  const sprint = mapSprint(sprintRow);
  const settings = getRawSettings(db);
  const language: Language =
    options.language || (settings.language === 'en' ? 'en' : 'de');
  const apiKey = settings.geminiApiKey || options.envGeminiKey || null;
  const model = settings.geminiModel || options.envGeminiModel || 'gemini-3.8-flash';

  const buckets = buildPlanningCandidates(db, sprintId, language);

  if (options.useAi && apiKey) {
    const projectRows = db
      .prepare('SELECT id, name FROM projects')
      .all() as Array<{ id: string; name: string }>;
    const projectNames = new Map(projectRows.map((p) => [p.id, p.name]));

    const msRows = db
      .prepare('SELECT id, title FROM milestones')
      .all() as Array<{ id: string; title: string }>;
    const msTitles = new Map(msRows.map((m) => [m.id, m.title]));

    const eligibleMap = new Map(buckets.eligible.map((c) => [c.workItem.id, c]));

    try {
      const aiResponse = await callGeminiPlanning({
        apiKey,
        model,
        language,
        sprintName: sprint.name,
        sprintGoal: sprint.goal,
        remainingAvailableMinutes: buckets.remainingAvailableMinutes,
        candidates: buckets.eligible.map((c) => ({
          id: c.workItem.id,
          title: c.workItem.title,
          effectiveMinutes: c.effectiveMinutes!,
          complexity: c.workItem.complexity,
          dueDate: c.workItem.dueDate,
          backlogOrder: c.priorityRank,
          projectName: c.workItem.projectId ? projectNames.get(c.workItem.projectId) ?? null : null,
          milestoneTitle: c.workItem.milestoneId
            ? msTitles.get(c.workItem.milestoneId) ?? null
            : null,
        })),
        fetchFn: options.fetchFn,
      });

      // Strict Post-Validation against real eligible IDs & available minutes!
      const seenIds = new Set<string>();
      const recommended: PlanningSuggestedPick[] = [];
      const overflowWarnings: PlanningProposal['overflowWarnings'] = [];
      let totalUsed = 0;

      for (const pick of aiResponse.selected) {
        if (seenIds.has(pick.workItemId)) continue;
        const cand = eligibleMap.get(pick.workItemId);
        if (!cand || cand.effectiveMinutes === null) {
          // Hallucinated, blocked, unestimated, or refined-needed ID: strictly rejected!
          continue;
        }
        seenIds.add(pick.workItemId);
        const mins = cand.effectiveMinutes;
        if (totalUsed + mins <= buckets.remainingAvailableMinutes) {
          totalUsed += mins;
          recommended.push({
            workItemId: cand.workItem.id,
            title: cand.workItem.title,
            effectiveMinutes: mins,
            rationale: pick.rationale || 'Gemini',
          });
        } else {
          overflowWarnings.push({
            workItemId: cand.workItem.id,
            title: cand.workItem.title,
            effectiveMinutes: mins,
            reason:
              language === 'de'
                ? 'Würde verfügbares Sprintbudget überschreiten (aus Vorschlag entfernt).'
                : 'Would exceed available sprint budget (removed from proposal).',
          });
        }
      }

      return {
        sprintId,
        mode: 'gemini',
        fallbackReason: null,
        modelUsed: model,
        budgetMinutes: sprint.budgetMinutes,
        bufferMinutes: sprint.bufferMinutes,
        netBudgetMinutes: buckets.netBudgetMinutes,
        alreadyCommittedMinutes: buckets.alreadyCommittedMinutes,
        remainingAvailableMinutes: buckets.remainingAvailableMinutes,
        proposedTotalMinutes: totalUsed,
        summary:
          aiResponse.summary ||
          (language === 'de'
            ? `${recommended.length} Tickets durch Gemini ausgewählt (${totalUsed} Min).`
            : `${recommended.length} tasks selected by Gemini (${totalUsed} min).`),
        recommended,
        overflowWarnings,
        unestimated: buckets.unestimated,
        needsRefinement: buckets.needsRefinement,
        excluded: buckets.excluded,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Gemini request failed';
      const fallback = deterministicSelect(
        buckets.eligible,
        buckets.remainingAvailableMinutes,
        language
      );
      return {
        sprintId,
        mode: 'deterministic_fallback',
        fallbackReason: reason,
        modelUsed: null,
        budgetMinutes: sprint.budgetMinutes,
        bufferMinutes: sprint.bufferMinutes,
        netBudgetMinutes: buckets.netBudgetMinutes,
        alreadyCommittedMinutes: buckets.alreadyCommittedMinutes,
        remainingAvailableMinutes: buckets.remainingAvailableMinutes,
        proposedTotalMinutes: fallback.totalMinutes,
        summary:
          language === 'de'
            ? `Deterministischer Plan (${fallback.picks.length} Tickets, ${fallback.totalMinutes} Min).`
            : `Deterministic plan (${fallback.picks.length} tasks, ${fallback.totalMinutes} min).`,
        recommended: fallback.picks,
        overflowWarnings: [],
        unestimated: buckets.unestimated,
        needsRefinement: buckets.needsRefinement,
        excluded: buckets.excluded,
      };
    }
  }

  const fallback = deterministicSelect(
    buckets.eligible,
    buckets.remainingAvailableMinutes,
    language
  );
  return {
    sprintId,
    mode: 'deterministic_fallback',
    fallbackReason:
      options.useAi && !apiKey
        ? language === 'de'
          ? 'Kein Gemini API Key konfiguriert – manueller/deterministischer Plan verwendet.'
          : 'No Gemini API key configured – used deterministic plan.'
        : null,
    modelUsed: null,
    budgetMinutes: sprint.budgetMinutes,
    bufferMinutes: sprint.bufferMinutes,
    netBudgetMinutes: buckets.netBudgetMinutes,
    alreadyCommittedMinutes: buckets.alreadyCommittedMinutes,
    remainingAvailableMinutes: buckets.remainingAvailableMinutes,
    proposedTotalMinutes: fallback.totalMinutes,
    summary:
      language === 'de'
        ? `Priorisierter Vorschlag: ${fallback.picks.length} Tickets (${fallback.totalMinutes} von ${buckets.remainingAvailableMinutes} verfügbaren Min).`
        : `Prioritized proposal: ${fallback.picks.length} tasks (${fallback.totalMinutes} of ${buckets.remainingAvailableMinutes} available min).`,
    recommended: fallback.picks,
    overflowWarnings: [],
    unestimated: buckets.unestimated,
    needsRefinement: buckets.needsRefinement,
    excluded: buckets.excluded,
  };
}

export function applyPlanningProposal(
  db: DbInstance,
  sprintId: string,
  workItemIds: string[]
): void {
  const tx = db.transaction(() => {
    for (const itemId of workItemIds) {
      addWorkItemToSprint(db, sprintId, itemId, 'planned');
    }
  });
  tx();
}
