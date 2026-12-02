import type { DbInstance } from './database.js';

interface Migration {
  version: number;
  name: string;
  disableForeignKeys?: boolean;
  up: (db: DbInstance) => void;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS workspace_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          language TEXT NOT NULL DEFAULT 'de',
          theme TEXT NOT NULL DEFAULT 'system',
          textScale TEXT NOT NULL DEFAULT 'normal',
          sizeMinutesJson TEXT NOT NULL,
          focusBgColor TEXT NOT NULL DEFAULT '#000000',
          geminiApiKey TEXT,
          geminiModel TEXT NOT NULL DEFAULT 'gemini-2.5-flash',
          calendarFeedToken TEXT NOT NULL,
          apiToken TEXT NOT NULL,
          googleClientId TEXT,
          googleClientSecret TEXT,
          googleRefreshToken TEXT,
          googleConnectedEmail TEXT,
          updatedAt TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS projects (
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

        CREATE TABLE IF NOT EXISTS tags (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          color TEXT NOT NULL DEFAULT '#64748b',
          createdAt TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS workflow_columns (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          category TEXT NOT NULL CHECK (category IN ('open', 'in_progress', 'done')),
          color TEXT NOT NULL DEFAULT '#64748b',
          sortOrder INTEGER NOT NULL DEFAULT 0,
          wipLimit INTEGER,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS goals (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT,
          projectId TEXT REFERENCES projects(id) ON DELETE SET NULL,
          targetDate TEXT,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'achieved', 'archived')),
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS milestones (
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

        CREATE TABLE IF NOT EXISTS work_items (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT,
          acceptanceCriteria TEXT,
          projectId TEXT REFERENCES projects(id) ON DELETE SET NULL,
          columnId TEXT NOT NULL REFERENCES workflow_columns(id),
          size TEXT CHECK (size IN ('XS', 'S', 'M', 'L', 'XL')),
          complexity TEXT CHECK (complexity IN ('easy', 'moderate', 'challenging', 'hard', 'genius')),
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

        CREATE INDEX IF NOT EXISTS idx_work_items_project ON work_items(projectId);
        CREATE INDEX IF NOT EXISTS idx_work_items_column ON work_items(columnId);
        CREATE INDEX IF NOT EXISTS idx_work_items_backlog ON work_items(backlogOrder);

        CREATE TABLE IF NOT EXISTS work_item_tags (
          workItemId TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
          tagId TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
          PRIMARY KEY (workItemId, tagId)
        );

        CREATE TABLE IF NOT EXISTS task_relations (
          id TEXT PRIMARY KEY,
          sourceId TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
          targetId TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
          type TEXT NOT NULL CHECK (type IN ('blocks', 'subtask_of', 'related_to')),
          createdAt TEXT NOT NULL,
          UNIQUE(sourceId, targetId, type),
          CHECK (sourceId != targetId)
        );

        CREATE INDEX IF NOT EXISTS idx_task_relations_source ON task_relations(sourceId);
        CREATE INDEX IF NOT EXISTS idx_task_relations_target ON task_relations(targetId);

        CREATE TABLE IF NOT EXISTS sprint_templates (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          durationDays INTEGER NOT NULL DEFAULT 7,
          budgetMinutes INTEGER NOT NULL DEFAULT 360,
          bufferMinutes INTEGER NOT NULL DEFAULT 60,
          ritualTemplateIdsJson TEXT NOT NULL DEFAULT '[]',
          isDefault INTEGER NOT NULL DEFAULT 0,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sprints (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          goal TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL CHECK (status IN ('planned', 'active', 'completed')),
          templateId TEXT REFERENCES sprint_templates(id) ON DELETE SET NULL,
          startDate TEXT NOT NULL,
          endDate TEXT NOT NULL,
          budgetMinutes INTEGER NOT NULL DEFAULT 360,
          bufferMinutes INTEGER NOT NULL DEFAULT 60,
          completedAt TEXT,
          reviewNote TEXT,
          goalAchieved INTEGER,
          completionIdempotencyKey TEXT UNIQUE,
          summarySnapshotJson TEXT,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_single_active_sprint
          ON sprints((1)) WHERE status = 'active';

        CREATE TABLE IF NOT EXISTS sprint_memberships (
          id TEXT PRIMARY KEY,
          sprintId TEXT NOT NULL REFERENCES sprints(id) ON DELETE CASCADE,
          workItemId TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
          addedAt TEXT NOT NULL,
          addedType TEXT NOT NULL CHECK (addedType IN ('planned', 'carryover', 'mid_sprint')),
          plannedMinutesSnapshot INTEGER,
          carriedOverFromSprintId TEXT REFERENCES sprints(id) ON DELETE SET NULL,
          finalColumnId TEXT,
          finalColumnName TEXT,
          finalColumnCategory TEXT CHECK (finalColumnCategory IN ('open', 'in_progress', 'done')),
          finalDisposition TEXT CHECK (finalDisposition IN ('completed', 'carried_over', 'returned_to_backlog')),
          finalRemainingMinutes INTEGER,
          UNIQUE(sprintId, workItemId)
        );

        CREATE INDEX IF NOT EXISTS idx_sprint_memberships_sprint ON sprint_memberships(sprintId);
        CREATE INDEX IF NOT EXISTS idx_sprint_memberships_item ON sprint_memberships(workItemId);

        CREATE TABLE IF NOT EXISTS focus_sessions (
          id TEXT PRIMARY KEY,
          workItemId TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
          sprintId TEXT REFERENCES sprints(id) ON DELETE SET NULL,
          status TEXT NOT NULL CHECK (status IN ('running', 'paused', 'completed', 'discarded')),
          budgetMinutes INTEGER,
          startedAt TEXT NOT NULL,
          endedAt TEXT,
          finishIdempotencyKey TEXT UNIQUE,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_single_active_focus
          ON focus_sessions((1)) WHERE status IN ('running', 'paused');

        CREATE TABLE IF NOT EXISTS focus_intervals (
          id TEXT PRIMARY KEY,
          sessionId TEXT NOT NULL REFERENCES focus_sessions(id) ON DELETE CASCADE,
          startedAt TEXT NOT NULL,
          endedAt TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_focus_intervals_session ON focus_intervals(sessionId);

        CREATE TABLE IF NOT EXISTS time_entries (
          id TEXT PRIMARY KEY,
          workItemId TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
          sprintId TEXT REFERENCES sprints(id) ON DELETE SET NULL,
          focusSessionId TEXT UNIQUE REFERENCES focus_sessions(id) ON DELETE SET NULL,
          durationSeconds INTEGER NOT NULL CHECK (durationSeconds >= 0),
          source TEXT NOT NULL CHECK (source IN ('focus', 'manual')),
          note TEXT,
          loggedAt TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_time_entries_work_item ON time_entries(workItemId);
        CREATE INDEX IF NOT EXISTS idx_time_entries_sprint ON time_entries(sprintId);

        CREATE TABLE IF NOT EXISTS ritual_templates (
          id TEXT PRIMARY KEY,
          type TEXT NOT NULL CHECK (type IN ('planning', 'daily', 'refinement', 'review', 'retrospective')),
          name TEXT NOT NULL,
          defaultDurationMinutes INTEGER NOT NULL DEFAULT 15,
          recurrenceJson TEXT,
          questionsJson TEXT NOT NULL DEFAULT '[]',
          isDefault INTEGER NOT NULL DEFAULT 0,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ritual_occurrences (
          id TEXT PRIMARY KEY,
          templateId TEXT REFERENCES ritual_templates(id) ON DELETE SET NULL,
          type TEXT NOT NULL CHECK (type IN ('planning', 'daily', 'refinement', 'review', 'retrospective')),
          title TEXT NOT NULL,
          sprintId TEXT REFERENCES sprints(id) ON DELETE SET NULL,
          scheduledAt TEXT NOT NULL,
          durationMinutes INTEGER NOT NULL DEFAULT 15,
          recurrenceJson TEXT,
          status TEXT NOT NULL CHECK (status IN ('scheduled', 'completed', 'skipped')),
          startedAt TEXT,
          completedAt TEXT,
          questionsSnapshotJson TEXT NOT NULL DEFAULT '[]',
          answersSnapshotJson TEXT NOT NULL DEFAULT '[]',
          linkedWorkItemIdsJson TEXT NOT NULL DEFAULT '[]',
          notes TEXT,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sidequests (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          notes TEXT,
          dueAt TEXT,
          reminderAt TEXT,
          recurrenceJson TEXT,
          status TEXT NOT NULL CHECK (status IN ('open', 'done')),
          completedAt TEXT,
          convertedWorkItemId TEXT REFERENCES work_items(id) ON DELETE SET NULL,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 2,
    name: 'ui_colors_and_daily_rename',
    up: (db) => {
      const cols = db
        .prepare('PRAGMA table_info(workspace_settings)')
        .all() as Array<{ name: string }>;
      const colNames = new Set(cols.map((c) => c.name));
      if (!colNames.has('uiPrimaryColor')) {
        db.exec(
          "ALTER TABLE workspace_settings ADD COLUMN uiPrimaryColor TEXT NOT NULL DEFAULT '#2563eb';"
        );
      }
      if (!colNames.has('uiDetailColor')) {
        db.exec(
          "ALTER TABLE workspace_settings ADD COLUMN uiDetailColor TEXT NOT NULL DEFAULT '#06b6d4';"
        );
      }
      if (!colNames.has('uiSurfaceColor')) {
        db.exec(
          "ALTER TABLE workspace_settings ADD COLUMN uiSurfaceColor TEXT NOT NULL DEFAULT '#0b1120';"
        );
      }
      db.prepare(
        "UPDATE ritual_templates SET name = 'Daily' WHERE id = 'rtpl-daily' AND name LIKE '%Abend-Check-in%';"
      ).run();
      db.prepare(
        "UPDATE ritual_occurrences SET title = 'Daily' WHERE title IN ('Abend-Check-in', 'Abend-Check-in / Daily');"
      ).run();
    },
  },
  {
    version: 3,
    name: 'google_calendar_sync',
    up: (db) => {
      const cols = db
        .prepare('PRAGMA table_info(workspace_settings)')
        .all() as Array<{ name: string }>;
      const colNames = new Set(cols.map((c) => c.name));
      if (!colNames.has('googleCalendarId')) {
        db.exec('ALTER TABLE workspace_settings ADD COLUMN googleCalendarId TEXT;');
      }
      if (!colNames.has('googleCalendarName')) {
        db.exec('ALTER TABLE workspace_settings ADD COLUMN googleCalendarName TEXT;');
      }
      if (!colNames.has('googleCalendarAutoSync')) {
        db.exec(
          'ALTER TABLE workspace_settings ADD COLUMN googleCalendarAutoSync INTEGER NOT NULL DEFAULT 1;'
        );
      }
      if (!colNames.has('googleSyncIncludeTasks')) {
        db.exec(
          'ALTER TABLE workspace_settings ADD COLUMN googleSyncIncludeTasks INTEGER NOT NULL DEFAULT 1;'
        );
      }
      if (!colNames.has('googleLastSyncAt')) {
        db.exec('ALTER TABLE workspace_settings ADD COLUMN googleLastSyncAt TEXT;');
      }
      if (!colNames.has('googleLastSyncError')) {
        db.exec('ALTER TABLE workspace_settings ADD COLUMN googleLastSyncError TEXT;');
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS google_calendar_sync_map (
          entityType TEXT NOT NULL CHECK (entityType IN ('ritual', 'sidequest', 'sprint', 'task')),
          entityId TEXT NOT NULL,
          calendarId TEXT NOT NULL,
          googleEventId TEXT NOT NULL,
          payloadHash TEXT NOT NULL,
          syncedAt TEXT NOT NULL,
          PRIMARY KEY (entityType, entityId)
        );
      `);
    },
  },
  {
    version: 4,
    name: 'goals_above_projects_and_flexible_milestones',
    disableForeignKeys: true,
    up: (db) => {
      const projCols = db
        .prepare('PRAGMA table_info(projects)')
        .all() as Array<{ name: string }>;
      const projColNames = new Set(projCols.map((c) => c.name));
      if (!projColNames.has('goalId')) {
        db.exec(
          'ALTER TABLE projects ADD COLUMN goalId TEXT REFERENCES goals(id) ON DELETE SET NULL;'
        );
      }

      const goalCols = db
        .prepare('PRAGMA table_info(goals)')
        .all() as Array<{ name: string }>;
      const goalColNames = new Set(goalCols.map((c) => c.name));
      if (goalColNames.has('projectId')) {
        const legacyLinks = db
          .prepare(
            'SELECT id, projectId FROM goals WHERE projectId IS NOT NULL ORDER BY createdAt ASC'
          )
          .all() as Array<{ id: string; projectId: string }>;
        const updateProjGoal = db.prepare(
          'UPDATE projects SET goalId = ? WHERE id = ? AND goalId IS NULL'
        );
        for (const link of legacyLinks) {
          updateProjGoal.run(link.id, link.projectId);
        }
        db.exec('UPDATE goals SET projectId = NULL WHERE projectId IS NOT NULL;');
      }

      const msCols = db
        .prepare('PRAGMA table_info(milestones)')
        .all() as Array<{ name: string }>;
      const msColNames = new Set(msCols.map((c) => c.name));
      if (!msColNames.has('projectId')) {
        db.exec(`
          CREATE TABLE milestones_new (
            id TEXT PRIMARY KEY,
            goalId TEXT REFERENCES goals(id) ON DELETE CASCADE,
            projectId TEXT REFERENCES projects(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            description TEXT,
            targetDate TEXT,
            completedAt TEXT,
            sortOrder INTEGER NOT NULL DEFAULT 0,
            createdAt TEXT NOT NULL,
            updatedAt TEXT NOT NULL,
            CHECK ((goalId IS NOT NULL AND projectId IS NULL) OR (goalId IS NULL AND projectId IS NOT NULL))
          );

          INSERT INTO milestones_new (
            id, goalId, projectId, title, description, targetDate, completedAt, sortOrder, createdAt, updatedAt
          )
          SELECT
            id, goalId, NULL, title, description, targetDate, completedAt, sortOrder, createdAt, updatedAt
          FROM milestones
          WHERE goalId IS NOT NULL;

          DROP TABLE milestones;
          ALTER TABLE milestones_new RENAME TO milestones;
        `);
      }

      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_projects_goal ON projects(goalId);
        CREATE INDEX IF NOT EXISTS idx_milestones_goal ON milestones(goalId);
        CREATE INDEX IF NOT EXISTS idx_milestones_project ON milestones(projectId);
      `);
    },
  },
  {
    version: 5,
    name: 'update_deprecated_gemini_models',
    up: (db) => {
      const hasSettings = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'workspace_settings'"
        )
        .get();
      if (!hasSettings) return;

      db.prepare(
        `UPDATE workspace_settings
         SET geminiModel = 'gemini-3.8-flash'
         WHERE geminiModel IN (
           'gemini-2.5-flash',
           'gemini-2.0-flash',
           'models/gemini-2.5-flash',
           'models/gemini-2.0-flash'
         )`
      ).run();
    },
  },
];

export function runMigrations(db: DbInstance): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      appliedAt TEXT NOT NULL
    );
  `);

  const applied = new Set<number>(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map(
      (r) => r.version
    )
  );

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    const tx = db.transaction(() => {
      migration.up(db);
      db.prepare('INSERT INTO schema_migrations (version, name, appliedAt) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        new Date().toISOString()
      );
    });

    if (migration.disableForeignKeys) {
      const fkWasEnabled = Boolean(db.pragma('foreign_keys', { simple: true }));
      db.pragma('foreign_keys = OFF');
      try {
        tx();
      } finally {
        if (fkWasEnabled) {
          db.pragma('foreign_keys = ON');
        }
      }
      const violations = db.pragma('foreign_key_check') as unknown[];
      if (violations.length > 0) {
        throw new Error(
          `Foreign key check failed after migration v${migration.version} (${migration.name}): ${JSON.stringify(violations)}`
        );
      }
    } else {
      tx();
    }
  }
}
