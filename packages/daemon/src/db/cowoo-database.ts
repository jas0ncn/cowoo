import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { migratePiHistory } from './pi-history.js'
import { migratePiRpc } from './pi-rpc-migration.js'
import { migrateAssigneeRouting } from './migrate-assignee-routing.js'
import { migrateThreadUserActivity } from './migrate-thread-user-activity.js'
import { withTransaction } from './row-mappers.js'

const INITIAL_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id                     TEXT PRIMARY KEY,
  name                   TEXT NOT NULL,
  repos_json             TEXT NOT NULL,
  default_workspace_mode TEXT NOT NULL DEFAULT 'local',
  created_at             INTEGER NOT NULL, updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agents (
  id             TEXT PRIMARY KEY,
  scope          TEXT NOT NULL,
  project_id     TEXT,
  name           TEXT NOT NULL,
  scope_summary  TEXT NOT NULL DEFAULT '',
  engine         TEXT NOT NULL,
  transport      TEXT NOT NULL,
  model          TEXT,
  config_json    TEXT NOT NULL DEFAULT '{}',
  created_at     INTEGER NOT NULL, updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS project_global_agents (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_id   TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  added_at   INTEGER NOT NULL,
  PRIMARY KEY (project_id, agent_id)
);

CREATE TABLE IF NOT EXISTS threads (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  workspace_mode  TEXT NOT NULL DEFAULT 'local',
  worktrees_json  TEXT NOT NULL DEFAULT '[]',
  auto_relay      INTEGER NOT NULL DEFAULT 1,
  status          TEXT NOT NULL DEFAULT 'idle',
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS thread_agent_sessions (
  thread_id         TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  agent_id          TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  transport         TEXT NOT NULL,
  engine            TEXT NOT NULL,
  native_session_id TEXT NOT NULL,
  updated_at        INTEGER NOT NULL,
  PRIMARY KEY (thread_id, agent_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id               TEXT PRIMARY KEY,
  thread_id        TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  sender_type      TEXT NOT NULL, sender_agent_id TEXT,
  target_agent_id  TEXT,
  content          TEXT NOT NULL DEFAULT '',
  steps_json       TEXT NOT NULL DEFAULT '[]',
  status           TEXT NOT NULL DEFAULT 'done',
  usage_json       TEXT,
  created_at       INTEGER NOT NULL, completed_at INTEGER
);

CREATE TABLE IF NOT EXISTS handoff_events (
  id                 TEXT PRIMARY KEY,
  thread_id          TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  source_message_id  TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  from_agent_id      TEXT NOT NULL,
  to_agent_id        TEXT NOT NULL,
  pair_key           TEXT NOT NULL,
  title              TEXT NOT NULL,
  content            TEXT NOT NULL,
  refs_json          TEXT NOT NULL DEFAULT '[]',
  status             TEXT NOT NULL DEFAULT 'queued',
  created_at         INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_thread_time
  ON messages(thread_id, created_at);

CREATE INDEX IF NOT EXISTS idx_handoff_guard
  ON handoff_events(thread_id, pair_key, created_at);
`

export class CowooDatabase {
  readonly db: DatabaseSync

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.migrate()
  }

  private migrate(): void {
    withTransaction(this.db, () => {
      this.db.exec(INITIAL_SCHEMA_SQL)
      const record = this.db.prepare(
        'INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)'
      )
      record.run(1, Date.now())
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 2').get()) return
      this.db.exec(`
        ALTER TABLE threads ADD COLUMN title_source TEXT NOT NULL DEFAULT 'manual';
        UPDATE threads SET title_source = 'pending', title = 'New Thread'
        WHERE title = 'New Thread' OR (title = 'General' AND id = (
          SELECT first.id FROM threads AS first WHERE first.project_id = threads.project_id
          ORDER BY first.created_at, first.rowid LIMIT 1
        ));
        UPDATE threads SET title_source = 'prompt', title = (
          SELECT substr(trim(replace(replace(replace(content, char(10), ' '), char(13), ' '), char(9), ' ')), 1, 72)
          FROM messages WHERE thread_id = threads.id AND sender_type = 'user' AND trim(content, char(9,10,13,32)) != ''
          ORDER BY created_at, rowid LIMIT 1
        ) WHERE title_source = 'pending' AND EXISTS (
          SELECT 1 FROM messages WHERE thread_id = threads.id AND sender_type = 'user' AND trim(content, char(9,10,13,32)) != ''
        );
      `)
      record.run(2, Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 3').get()) return
      this.db
        .exec(`ALTER TABLE threads ADD COLUMN direct_agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE;
        CREATE UNIQUE INDEX idx_direct_thread ON threads(project_id, direct_agent_id) WHERE direct_agent_id IS NOT NULL`)
      this.db.prepare('INSERT INTO schema_migrations VALUES (3, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 4').get()) return
      this.db.exec('ALTER TABLE threads ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0')
      this.db.prepare('INSERT INTO schema_migrations VALUES (4, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 5').get()) return
      this.db.exec('ALTER TABLE agents ADD COLUMN archived_at INTEGER')
      this.db.prepare('INSERT INTO schema_migrations VALUES (5, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 6').get()) return
      this.db.exec("ALTER TABLE messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'")
      this.db.prepare('INSERT INTO schema_migrations VALUES (6, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 7').get()) return
      this.db.exec(`
        UPDATE handoff_events SET status = 'queued'
        WHERE status = 'pending_confirm' AND thread_id IN (
          SELECT id FROM threads WHERE auto_relay = 0 AND direct_agent_id IS NULL
        );
        UPDATE threads SET status = 'idle'
        WHERE status = 'paused_guard' AND auto_relay = 0 AND direct_agent_id IS NULL;
        ALTER TABLE threads DROP COLUMN auto_relay;
      `)
      this.db.prepare('INSERT INTO schema_migrations VALUES (7, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 8').get()) return
      const now = Date.now()
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS browser_settings (
          id            INTEGER PRIMARY KEY CHECK (id = 1),
          settings_json TEXT NOT NULL,
          updated_at    INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS browser_site_permissions (
          id               TEXT PRIMARY KEY,
          pattern          TEXT NOT NULL UNIQUE,
          permissions_json TEXT NOT NULL,
          updated_at       INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS browser_history (
          id          TEXT PRIMARY KEY,
          url         TEXT NOT NULL,
          title       TEXT NOT NULL DEFAULT '',
          favicon_url TEXT,
          visited_at  INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_browser_history_visited_at
          ON browser_history(visited_at DESC);

        CREATE INDEX IF NOT EXISTS idx_browser_history_url
          ON browser_history(url);
      `)
      this.db
        .prepare(
          'INSERT OR IGNORE INTO browser_site_permissions (id, pattern, permissions_json, updated_at) VALUES (?, ?, ?, ?)'
        )
        .run('default', 'default', JSON.stringify({ browse: 'ask', download: 'ask' }), now)
      this.db.prepare('INSERT INTO schema_migrations VALUES (8, ?)').run(now)
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 9').get()) return
      this.db.exec('ALTER TABLE projects ADD COLUMN archived_at INTEGER')
      this.db.prepare('INSERT INTO schema_migrations VALUES (9, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      // Early local builds used version 10 for agent permissions instead of automations.
      if (
        this.db
          .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'automations'")
          .get()
      )
        return
      const now = Date.now()
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS automations (
          id               TEXT PRIMARY KEY,
          project_id       TEXT REFERENCES projects(id) ON DELETE SET NULL,
          name             TEXT NOT NULL,
          prompt           TEXT NOT NULL,
          engine           TEXT NOT NULL,
          model            TEXT,
          schedule         TEXT NOT NULL,
          enabled          INTEGER NOT NULL DEFAULT 1,
          last_run_at      INTEGER,
          last_run_status  TEXT,
          last_run_summary TEXT,
          next_run_at      INTEGER,
          created_by       TEXT NOT NULL DEFAULT 'user',
          created_at       INTEGER NOT NULL,
          updated_at       INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS automation_runs (
          id             TEXT PRIMARY KEY,
          automation_id  TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
          status         TEXT NOT NULL,
          output         TEXT NOT NULL DEFAULT '',
          error_message  TEXT,
          started_at     INTEGER NOT NULL,
          completed_at   INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_automation_runs_started
          ON automation_runs(automation_id, started_at DESC);
      `)
      this.db.prepare('INSERT OR IGNORE INTO schema_migrations VALUES (10, ?)').run(now)
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 11').get()) return
      if (
        !this.db
          .prepare("SELECT 1 FROM pragma_table_info('agents') WHERE name = 'permission_mode'")
          .get()
      ) {
        this.db.exec('ALTER TABLE agents ADD COLUMN permission_mode TEXT')
      }
      this.db.prepare('INSERT INTO schema_migrations VALUES (11, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 12').get()) return
      this.db
        .exec(`ALTER TABLE projects ADD COLUMN manager_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL;
        UPDATE projects SET manager_agent_id = (SELECT id FROM agents WHERE project_id = projects.id AND scope = 'builtin' AND archived_at IS NULL ORDER BY created_at, id LIMIT 1)`)
      this.db.prepare('INSERT INTO schema_migrations VALUES (12, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 13').get()) return
      this.db.exec('ALTER TABLE messages ADD COLUMN resume_retry_json TEXT')
      this.db.prepare('INSERT INTO schema_migrations VALUES (13, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 14').get()) return
      this.db.exec(`ALTER TABLE handoff_events ADD COLUMN dispatched_at INTEGER;
        CREATE INDEX idx_messages_agent_completion ON messages(thread_id, completed_at) WHERE sender_type = 'agent' AND status = 'done'`)
      this.db.prepare('INSERT INTO schema_migrations VALUES (14, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 15').get()) return
      this.db.exec(
        "UPDATE threads SET workspace_mode = 'local' WHERE direct_agent_id IS NOT NULL AND workspace_mode = 'worktree' AND worktrees_json = '[]'"
      )
      this.db.prepare('INSERT INTO schema_migrations VALUES (15, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 16').get()) return
      this.db.exec('ALTER TABLE agents ADD COLUMN reasoning_json TEXT')
      this.db.exec('ALTER TABLE automations ADD COLUMN reasoning_json TEXT')
      this.db.prepare('INSERT INTO schema_migrations VALUES (16, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 17').get()) return
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS owned_native_sessions (
          engine            TEXT NOT NULL,
          native_session_id TEXT NOT NULL,
          created_at        INTEGER NOT NULL,
          PRIMARY KEY (engine, native_session_id)
        );
        INSERT OR IGNORE INTO owned_native_sessions (engine, native_session_id, created_at)
        SELECT engine, native_session_id, updated_at FROM thread_agent_sessions;

        CREATE TABLE IF NOT EXISTS thread_referenced_sessions (
          thread_id            TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
          session_key          TEXT NOT NULL,
          source               TEXT NOT NULL,
          title_snapshot       TEXT NOT NULL,
          last_referenced_at   INTEGER NOT NULL,
          last_synced_revision TEXT,
          PRIMARY KEY (thread_id, session_key)
        );
        CREATE INDEX IF NOT EXISTS idx_thread_ref_sessions_order
          ON thread_referenced_sessions(thread_id, last_referenced_at DESC);
      `)
      this.db.prepare('INSERT INTO schema_migrations VALUES (17, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 18').get()) return
      this.db.exec(`
        ALTER TABLE automations ADD COLUMN agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL;
        ALTER TABLE automations DROP COLUMN engine;
        ALTER TABLE automations DROP COLUMN model;
        ALTER TABLE automations DROP COLUMN reasoning_json;
        UPDATE automations SET enabled = 0, next_run_at = NULL;
      `)
      this.db.prepare('INSERT INTO schema_migrations VALUES (18, ?)').run(Date.now())
    })
    withTransaction(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = 19').get()) return
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS git_change_attributions (
          id             TEXT PRIMARY KEY,
          project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          repo_realpath  TEXT NOT NULL,
          file_path      TEXT NOT NULL,
          head_sha       TEXT NOT NULL,
          author_kind    TEXT NOT NULL,
          agent_id       TEXT REFERENCES agents(id) ON DELETE SET NULL,
          thread_id      TEXT REFERENCES threads(id) ON DELETE SET NULL,
          message_id     TEXT,
          ranges_json    TEXT NOT NULL,
          updated_at     INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_git_attr_repo_file
          ON git_change_attributions(repo_realpath, file_path);
        CREATE INDEX IF NOT EXISTS idx_git_attr_project_agent
          ON git_change_attributions(project_id, agent_id);
        CREATE INDEX IF NOT EXISTS idx_git_attr_thread
          ON git_change_attributions(thread_id);
        ALTER TABLE messages ADD COLUMN diff_refs_json TEXT;
      `)
      this.db.prepare('INSERT INTO schema_migrations VALUES (19, ?)').run(Date.now())
    })
    migratePiRpc(this.db)
    migratePiHistory(this.db)
    migrateAssigneeRouting(this.db)
    migrateThreadUserActivity(this.db)
  }

  close(): void {
    this.db.close()
  }
}
