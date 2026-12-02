import { randomBytes, randomUUID } from 'node:crypto';
import type { RitualQuestion, RitualType } from '@solo-sprints/shared';
import type { DbInstance } from './database.js';
import { DEFAULT_SIZE_MINUTES } from './mappers.js';

export const DEFAULT_RITUAL_QUESTIONS: Record<RitualType, RitualQuestion[]> = {
  planning: [
    {
      id: 'plan-q1',
      promptDe: 'Was ist mein klares Sprintziel für diese Woche?',
      promptEn: 'What is my clear sprint goal for this week?',
    },
    {
      id: 'plan-q2',
      promptDe: 'Welche Termine oder Engpässe beeinflussen mein Stundenbudget?',
      promptEn: 'Which appointments or constraints affect my hour budget?',
    },
    {
      id: 'plan-q3',
      promptDe: 'Welche Überträge oder Prioritäten müssen zuerst hinein?',
      promptEn: 'Which carryovers or priorities must go in first?',
    },
  ],
  daily: [
    {
      id: 'daily-q1',
      promptDe: 'Was ist seit dem letzten Daily passiert?',
      promptEn: 'What happened since the last daily?',
    },
    {
      id: 'daily-q2',
      promptDe: 'Was ist mein nächster Schritt?',
      promptEn: 'What is my next step?',
    },
    {
      id: 'daily-q3',
      promptDe: 'Was blockiert mich?',
      promptEn: 'What is blocking me?',
    },
  ],
  refinement: [
    {
      id: 'ref-q1',
      promptDe: 'Ist das Ziel und Erledigungskriterium jedes markierten Tickets klar?',
      promptEn: 'Are the goal and acceptance criteria clear for each flagged ticket?',
    },
    {
      id: 'ref-q2',
      promptDe: 'Sind Umfang, Komplexität und Abhängigkeiten realistisch gesetzt?',
      promptEn: 'Are size, complexity, and dependencies set realistically?',
    },
  ],
  review: [
    {
      id: 'rev-q1',
      promptDe: 'Was wurde im Sprint konkret erreicht und geliefert?',
      promptEn: 'What was concretely achieved and delivered in this sprint?',
    },
    {
      id: 'rev-q2',
      promptDe: 'Wurde das Sprintziel erreicht – und warum bzw. warum nicht?',
      promptEn: 'Was the sprint goal achieved – and why or why not?',
    },
  ],
  retrospective: [
    {
      id: 'retro-q1',
      fieldType: 'text',
      promptDe: 'Was hat geholfen und soll beibehalten werden?',
      promptEn: 'What helped and should be kept?',
    },
    {
      id: 'retro-q2',
      fieldType: 'text',
      promptDe: 'Was möchte ich nächste Woche konkret ändern?',
      promptEn: 'What concrete change do I want to try next week?',
    },
    {
      id: 'retro-action-1',
      fieldType: 'create_backlog_ticket',
      promptDe: 'Konkrete Maßnahme fürs Backlog anlegen',
      promptEn: 'Create concrete action for Backlog',
    },
  ],
};

export function ensureWorkspaceBootstrap(db: DbInstance): void {
  const now = new Date().toISOString();

  const existingSettings = db
    .prepare('SELECT id FROM workspace_settings WHERE id = 1')
    .get();
  if (!existingSettings) {
    db.prepare(
      `INSERT INTO workspace_settings (
        id, language, theme, textScale, sizeMinutesJson, focusBgColor,
        geminiModel, calendarFeedToken, apiToken, updatedAt
      ) VALUES (1, 'de', 'system', 'normal', ?, '#000000', 'gemini-3.8-flash', ?, ?, ?)`
    ).run(
      JSON.stringify(DEFAULT_SIZE_MINUTES),
      randomBytes(18).toString('hex'),
      randomBytes(18).toString('hex'),
      now
    );
  }

  const colCount = (
    db.prepare('SELECT COUNT(*) as c FROM workflow_columns').get() as { c: number }
  ).c;
  if (colCount === 0) {
    const insertCol = db.prepare(
      `INSERT INTO workflow_columns (id, name, category, color, sortOrder, wipLimit, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`
    );
    insertCol.run('col-open', 'To Do', 'open', '#64748b', 0, now, now);
    insertCol.run('col-progress', 'In Progress', 'in_progress', '#2563eb', 1, now, now);
    insertCol.run('col-done', 'Done', 'done', '#16a34a', 2, now, now);
  }

  const tplCount = (
    db.prepare('SELECT COUNT(*) as c FROM sprint_templates').get() as { c: number }
  ).c;
  if (tplCount === 0) {
    const insertTpl = db.prepare(
      `INSERT INTO sprint_templates (id, name, durationDays, budgetMinutes, bufferMinutes, ritualTemplateIdsJson, isDefault, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, '[]', ?, ?, ?)`
    );
    insertTpl.run('stpl-standard', 'Standardwoche (6h / 1h Puffer)', 7, 360, 60, 1, now, now);
    insertTpl.run('stpl-focus', 'Fokuswoche (10h / 1.5h Puffer)', 7, 600, 90, 0, now, now);
  }

  const ritualCount = (
    db.prepare('SELECT COUNT(*) as c FROM ritual_templates').get() as { c: number }
  ).c;
  if (ritualCount === 0) {
    const insertRit = db.prepare(
      `INSERT INTO ritual_templates (id, type, name, defaultDurationMinutes, recurrenceJson, questionsJson, isDefault, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
    );
    insertRit.run(
      'rtpl-planning',
      'planning',
      'Wochenplanung / Sprint Planning',
      30,
      JSON.stringify({ frequency: 'weekly' }),
      JSON.stringify(DEFAULT_RITUAL_QUESTIONS.planning),
      now,
      now
    );
    insertRit.run(
      'rtpl-daily',
      'daily',
      'Daily',
      10,
      JSON.stringify({ frequency: 'daily' }),
      JSON.stringify(DEFAULT_RITUAL_QUESTIONS.daily),
      now,
      now
    );
    insertRit.run(
      'rtpl-refinement',
      'refinement',
      'Backlog Refinement',
      20,
      JSON.stringify({ frequency: 'weekly' }),
      JSON.stringify(DEFAULT_RITUAL_QUESTIONS.refinement),
      now,
      now
    );
    insertRit.run(
      'rtpl-review',
      'review',
      'Sprint Review',
      20,
      JSON.stringify({ frequency: 'weekly' }),
      JSON.stringify(DEFAULT_RITUAL_QUESTIONS.review),
      now,
      now
    );
    insertRit.run(
      'rtpl-retro',
      'retrospective',
      'Retrospektive',
      20,
      JSON.stringify({ frequency: 'weekly' }),
      JSON.stringify(DEFAULT_RITUAL_QUESTIONS.retrospective),
      now,
      now
    );
  }
}

export function resetWorkspaceData(db: DbInstance): void {
  const tx = db.transaction(() => {
    db.exec(`
      DELETE FROM time_entries;
      DELETE FROM focus_intervals;
      DELETE FROM focus_sessions;
      DELETE FROM sprint_memberships;
      DELETE FROM ritual_occurrences;
      DELETE FROM sidequests;
      DELETE FROM task_relations;
      DELETE FROM work_item_tags;
      DELETE FROM work_items;
      DELETE FROM sprints;
      DELETE FROM milestones;
      DELETE FROM goals;
      DELETE FROM tags;
      DELETE FROM projects;
      DELETE FROM workflow_columns;
      DELETE FROM sprint_templates;
      DELETE FROM ritual_templates;
    `);
  });
  tx();
  ensureWorkspaceBootstrap(db);
}

export function seedDemoWorkspace(db: DbInstance): void {
  resetWorkspaceData(db);

  const now = new Date();
  const isoNow = now.toISOString();
  const dayMs = 86_400_000;
  const sprintStart = new Date(now.getTime() - 5 * dayMs).toISOString();
  const sprintEnd = new Date(now.getTime() + 2 * dayMs).toISOString();
  const tomorrow = new Date(now.getTime() + 1 * dayMs).toISOString();
  const nextWeek = new Date(now.getTime() + 7 * dayMs).toISOString();

  const tx = db.transaction(() => {
    // 4 workflow columns matching acceptance scenario (including custom "Wartet")
    db.prepare('DELETE FROM workflow_columns').run();
    const insertCol = db.prepare(
      `INSERT INTO workflow_columns (id, name, category, color, sortOrder, wipLimit, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`
    );
    insertCol.run('col-open', 'To Do', 'open', '#64748b', 0, isoNow, isoNow);
    insertCol.run('col-progress', 'In Progress', 'in_progress', '#2563eb', 1, isoNow, isoNow);
    insertCol.run('col-waiting', 'Wartet', 'open', '#d97706', 2, isoNow, isoNow);
    insertCol.run('col-done', 'Done', 'done', '#16a34a', 3, isoNow, isoNow);

    // Top-level Goal first (so projects.goalId FK is satisfied)
    db.prepare(
      `INSERT INTO goals (id, title, description, projectId, targetDate, status, createdAt, updatedAt)
       VALUES (?, ?, ?, NULL, ?, 'active', ?, ?)`
    ).run(
      'goal-bahnhof',
      'Modellbahnhof fertigstellen',
      'Alle Bahnsteig-Module konstruieren, drucken und bemalen',
      nextWeek,
      isoNow,
      isoNow
    );

    // 2 projects: Studium (standalone) & 3D-Druck (assigned to Goal "Modellbahnhof fertigstellen")
    const insertProj = db.prepare(
      `INSERT INTO projects (id, goalId, name, description, color, icon, archived, sortOrder, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    );
    insertProj.run(
      'proj-studium',
      null,
      'Studium',
      'Vorlesungen, Übungen & Prüfungsvorbereitung',
      '#2563eb',
      'graduation-cap',
      0,
      isoNow,
      isoNow
    );
    insertProj.run(
      'proj-3d',
      'goal-bahnhof',
      '3D-Druck',
      'CAD-Konstruktion, Slicing & Testdrucke für Modellbau',
      '#ea580c',
      'box',
      1,
      isoNow,
      isoNow
    );

    // Tags
    const insertTag = db.prepare(
      'INSERT INTO tags (id, name, color, createdAt) VALUES (?, ?, ?, ?)'
    );
    insertTag.run('tag-cad', 'CAD', '#f97316', isoNow);
    insertTag.run('tag-drucker', 'Drucker', '#10b981', isoNow);
    insertTag.run('tag-klausur', 'Klausur', '#6366f1', isoNow);

    // Milestones: 1 project milestone under 3D-Druck + 1 direct goal milestone under Modellbahnhof
    const insertMilestone = db.prepare(
      `INSERT INTO milestones (id, goalId, projectId, title, description, targetDate, completedAt, sortOrder, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    );
    insertMilestone.run(
      'ms-bahnsteig',
      null,
      'proj-3d',
      'Bahnsteig-Prototyp V1',
      'Erster maßhaltiger Testdruck inkl. Kantenelement',
      nextWeek,
      0,
      isoNow,
      isoNow
    );
    insertMilestone.run(
      'ms-eroeffnung',
      'goal-bahnhof',
      null,
      'Anlagen-Abnahme & Beleuchtungstest',
      'Gesamtaufbau auf der Platte prüfen und Lichtleiste in Betrieb nehmen',
      nextWeek,
      0,
      isoNow,
      isoNow
    );

    // Active Sprint (6h budget, 1h buffer -> 5h net)
    db.prepare(
      `INSERT INTO sprints (id, name, goal, status, templateId, startDate, endDate, budgetMinutes, bufferMinutes, createdAt, updatedAt)
       VALUES (?, ?, ?, 'active', 'stpl-standard', ?, ?, 360, 60, ?, ?)`
    ).run(
      'sprint-demo-1',
      'Woche 1 · Fundament & Prototyp',
      'Bahnsteig-CAD abschließen und zwei Übungsblätter im Studium erledigen',
      sprintStart,
      sprintEnd,
      isoNow,
      isoNow
    );

    // Work Items:
    // 4 in active sprint across the 4 columns + backlog/inbox/AI planning showcase items
    const insertItem = db.prepare(
      `INSERT INTO work_items (
        id, title, description, acceptanceCriteria, projectId, columnId, size, complexity,
        remainingMinutes, dueDate, externalDependency, externalDependencyDate,
        needsRefinement, pinnedForToday, milestoneId, backlogOrder, columnOrder, archived, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    );

    // Sprint item 1: Done (Studium)
    insertItem.run(
      'wi-sp-1',
      'Übungsblatt 3 Stochastik abgeben',
      'Aufgaben 1 bis 4 sauber aufschreiben und hochladen.',
      'PDF im Moodle-Kurs hochgeladen',
      'proj-studium',
      'col-done',
      'M',
      'moderate',
      null,
      null,
      null,
      null,
      0,
      0,
      null,
      0,
      0,
      isoNow,
      isoNow
    );
    // Sprint item 2: In Progress (3D-Druck)
    insertItem.run(
      'wi-sp-2',
      'Bahnsteig-Profil im CAD anpassen',
      'Spaltmaß für LED-Leiste auf 3,2 mm erweitern.',
      'STEP-Export liegt im Druckordner',
      'proj-3d',
      'col-progress',
      'M',
      'challenging',
      null,
      tomorrow,
      null,
      null,
      0,
      1,
      'ms-bahnsteig',
      1,
      0,
      isoNow,
      isoNow
    );
    // Sprint item 3: Open / To Do (Studium)
    insertItem.run(
      'wi-sp-3',
      'Zusammenfassung Kapitel 4 schreiben',
      'Kernaussagen und Formeln auf 2 Seiten verdichten.',
      'Anki-Karten erstellt',
      'proj-studium',
      'col-open',
      'S',
      'easy',
      null,
      null,
      null,
      null,
      0,
      0,
      null,
      2,
      0,
      isoNow,
      isoNow
    );
    // Sprint item 4: Waiting / Wartet (3D-Druck)
    insertItem.run(
      'wi-sp-4',
      'Filament-Lieferung PETG Grau prüfen',
      'Wartet auf Paketdienst vor dem Serien-Testdruck.',
      'Spule getrocknet und kalibriert',
      'proj-3d',
      'col-waiting',
      'XS',
      'easy',
      null,
      null,
      'DHL-Lieferung Spule PETG Grau',
      tomorrow,
      0,
      0,
      'ms-bahnsteig',
      3,
      0,
      isoNow,
      isoNow
    );

    const insertMem = db.prepare(
      `INSERT INTO sprint_memberships (id, sprintId, workItemId, addedAt, addedType, plannedMinutesSnapshot)
       VALUES (?, 'sprint-demo-1', ?, ?, 'planned', ?)`
    );
    insertMem.run(randomUUID(), 'wi-sp-1', isoNow, 60);
    insertMem.run(randomUUID(), 'wi-sp-2', isoNow, 60);
    insertMem.run(randomUUID(), 'wi-sp-3', isoNow, 30);
    insertMem.run(randomUUID(), 'wi-sp-4', isoNow, 15);

    // Inbox item (no project, needs refinement)
    insertItem.run(
      'wi-inbox-1',
      'Testdruck Bahnsteigkante',
      null,
      null,
      null,
      'col-open',
      null,
      null,
      null,
      null,
      null,
      null,
      1,
      0,
      null,
      0,
      1,
      isoNow,
      isoNow
    );

    // Backlog XL item with 45m remaining
    insertItem.run(
      'wi-bl-xl',
      'Druckbett-Nivellierung & Mesh finalisieren',
      'Übertragenes Großticket mit kleinem Restaufwand.',
      'First-Layer-Test gleichmäßig',
      'proj-3d',
      'col-open',
      'XL',
      'hard',
      45,
      tomorrow,
      null,
      null,
      0,
      0,
      'ms-bahnsteig',
      1,
      2,
      isoNow,
      isoNow
    );

    // Unestimated backlog item
    insertItem.run(
      'wi-bl-unest',
      'Literaturrecherche Seminararbeit sortieren',
      'Quellen in Zotero verschlagworten.',
      null,
      'proj-studium',
      'col-open',
      null,
      'moderate',
      null,
      null,
      null,
      null,
      0,
      0,
      null,
      2,
      3,
      isoNow,
      isoNow
    );

    // Externally blocked item (unclear release date)
    insertItem.run(
      'wi-bl-ext',
      'Ersatz-Düse 0.2mm einbauen',
      'Kann erst begonnen werden, sobald der Händler Ersatz liefert.',
      'Flow-Test mit 0.2mm Düse bestanden',
      'proj-3d',
      'col-open',
      'S',
      'moderate',
      null,
      null,
      'Warte auf Antwort vom Support (unklarer Liefertermin)',
      null,
      0,
      0,
      null,
      3,
      4,
      isoNow,
      isoNow
    );

    // Standard backlog candidate
    insertItem.run(
      'wi-bl-ready',
      'Altklausur 2024 Teil A durchrechnen',
      'Ohne Musterlösung in 60 Minuten simulieren.',
      'Fehlerliste notiert',
      'proj-studium',
      'col-open',
      'M',
      'challenging',
      null,
      nextWeek,
      null,
      null,
      0,
      0,
      null,
      4,
      5,
      isoNow,
      isoNow
    );

    // Tags on items
    db.prepare('INSERT INTO work_item_tags (workItemId, tagId) VALUES (?, ?)').run('wi-sp-2', 'tag-cad');
    db.prepare('INSERT INTO work_item_tags (workItemId, tagId) VALUES (?, ?)').run('wi-bl-xl', 'tag-drucker');
    db.prepare('INSERT INTO work_item_tags (workItemId, tagId) VALUES (?, ?)').run('wi-bl-ready', 'tag-klausur');

    // Relation: wi-sp-2 blocks wi-bl-xl (visible in details & planning!)
    db.prepare(
      `INSERT INTO task_relations (id, sourceId, targetId, type, createdAt)
       VALUES (?, 'wi-sp-2', 'wi-bl-xl', 'blocks', ?)`
    ).run('rel-demo-1', isoNow);

    // Scheduled Ritual occurrence
    db.prepare(
      `INSERT INTO ritual_occurrences (
        id, templateId, type, title, sprintId, scheduledAt, durationMinutes,
        recurrenceJson, status, questionsSnapshotJson, answersSnapshotJson, linkedWorkItemIdsJson,
        createdAt, updatedAt
      ) VALUES (?, 'rtpl-daily', 'daily', 'Daily', 'sprint-demo-1', ?, 10, ?, 'scheduled', ?, '[]', '[]', ?, ?)`
    ).run(
      'rocc-demo-daily',
      isoNow,
      JSON.stringify({ frequency: 'daily' }),
      JSON.stringify(DEFAULT_RITUAL_QUESTIONS.daily),
      isoNow,
      isoNow
    );

    // Sidequest: Müll rausbringen (due today so it shows on Heute and moves to next week on check-off)
    db.prepare(
      `INSERT INTO sidequests (id, title, notes, dueAt, reminderAt, recurrenceJson, status, createdAt, updatedAt)
       VALUES (?, 'Müll rausbringen', 'Gelber Sack und Restmüll vor 20 Uhr an die Straße stellen.', ?, ?, ?, 'open', ?, ?)`
    ).run(
      'sq-muell',
      isoNow,
      isoNow,
      JSON.stringify({ frequency: 'weekly' }),
      isoNow,
      isoNow
    );
  });

  tx();
}
