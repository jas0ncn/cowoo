import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

const AGENT_GROWTH_SCHEMA_VERSION = 37
const GROWTH_REVISION_RECOVERY_VERSION = 38
const DISTILLATION_PENDING_SINCE_VERSION = 39

const AGENT_GROWTH_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS agent_asset_revisions (
  id TEXT PRIMARY KEY,
  growth_event_id TEXT NOT NULL,
  project_id TEXT,
  agent_id TEXT NOT NULL,
  asset_kind TEXT NOT NULL,
  asset_key TEXT NOT NULL,
  operation TEXT NOT NULL,
  before_content TEXT,
  after_content TEXT,
  reverted_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asset_revisions_event ON agent_asset_revisions(growth_event_id);
CREATE INDEX IF NOT EXISTS idx_asset_revisions_agent ON agent_asset_revisions(agent_id, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_growth_events (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  agent_id TEXT NOT NULL,
  thread_id TEXT,
  kind TEXT NOT NULL,
  trigger_source TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  metadata_json TEXT NOT NULL,
  read_at INTEGER,
  reverted_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_growth_events_created ON agent_growth_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_growth_events_agent ON agent_growth_events(agent_id, created_at DESC);

CREATE TABLE IF NOT EXISTS thread_distillation_state (
  thread_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  last_distilled_message_id TEXT,
  last_distilled_at INTEGER,
  pending_signal_count INTEGER NOT NULL DEFAULT 0,
  pending_reasons_json TEXT NOT NULL DEFAULT '[]',
  last_activity_at INTEGER NOT NULL,
  PRIMARY KEY (thread_id, agent_id)
);
CREATE INDEX IF NOT EXISTS idx_distillation_pending
  ON thread_distillation_state(pending_signal_count, last_activity_at);

CREATE TABLE IF NOT EXISTS local_skill_usage (
  skill_key TEXT PRIMARY KEY,
  skill_name TEXT NOT NULL,
  skill_scope TEXT NOT NULL,
  owner_agent_id TEXT,
  use_count INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER,
  last_used_by_agent_id TEXT,
  last_thread_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_skill_usage_scope ON local_skill_usage(skill_scope, use_count DESC);
CREATE INDEX IF NOT EXISTS idx_local_skill_usage_owner ON local_skill_usage(owner_agent_id, use_count DESC);

CREATE TABLE IF NOT EXISTS system_agent_sessions (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,
  trigger_source TEXT NOT NULL,
  project_id TEXT,
  agent_id TEXT NOT NULL,
  thread_id TEXT,
  engine TEXT NOT NULL,
  model TEXT,
  native_session_id TEXT,
  status TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cache_read_tokens INTEGER,
  context_tokens INTEGER,
  cost_usd REAL,
  started_at INTEGER NOT NULL,
  completed_at INTEGER,
  duration_ms INTEGER,
  error_message TEXT,
  growth_event_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_system_sessions_started ON system_agent_sessions(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_sessions_agent ON system_agent_sessions(agent_id, started_at DESC);
`

export function migrateAgentGrowth(db: DatabaseSync): void {
  withTransaction(db, () => {
    const hasVersion = db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?')
    const recordVersion = db.prepare(
      'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)'
    )
    if (!hasVersion.get(AGENT_GROWTH_SCHEMA_VERSION)) {
      db.exec(AGENT_GROWTH_SCHEMA_SQL)
      recordVersion.run(AGENT_GROWTH_SCHEMA_VERSION, Date.now())
    }
    if (!hasVersion.get(GROWTH_REVISION_RECOVERY_VERSION)) {
      db.exec(`
        ALTER TABLE agent_growth_events ADD COLUMN apply_owner_pid INTEGER;
        ALTER TABLE agent_asset_revisions ADD COLUMN before_scope_summary TEXT;
        ALTER TABLE agent_asset_revisions ADD COLUMN after_scope_summary TEXT;
      `)
      recordVersion.run(GROWTH_REVISION_RECOVERY_VERSION, Date.now())
    }
    if (!hasVersion.get(DISTILLATION_PENDING_SINCE_VERSION)) {
      db.exec(`
        ALTER TABLE thread_distillation_state ADD COLUMN pending_since INTEGER;
        UPDATE thread_distillation_state SET pending_since = last_activity_at
          WHERE pending_signal_count > 0;
      `)
      recordVersion.run(DISTILLATION_PENDING_SINCE_VERSION, Date.now())
    }
  })
}
