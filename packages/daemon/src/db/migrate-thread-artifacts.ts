import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateThreadArtifacts(db: DatabaseSync): void {
  withTransaction(db, () => {
    const applied = db.prepare('SELECT 1 FROM schema_migrations WHERE version = 45').get()
    const hasBaseline = db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'thread_artifact_baseline_entries'"
      )
      .get()
    // Screen Snap preview builds already used v45 without the artifact tables.
    if (applied && hasBaseline) {
      if (
        !db
          .prepare(
            "SELECT 1 FROM pragma_table_info('thread_artifact_baseline_entries') WHERE name = 'content_hash'"
          )
          .get()
      )
        db.exec('ALTER TABLE thread_artifact_baseline_entries ADD COLUMN content_hash TEXT')
      return
    }
    db.exec(`
CREATE TABLE IF NOT EXISTS thread_artifact_baselines (
  thread_id           TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
  captured_at         INTEGER NOT NULL,
  baseline_file_count INTEGER NOT NULL DEFAULT 0,
  truncated           INTEGER NOT NULL DEFAULT 0,
  truncate_reason     TEXT,
  roots_json          TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS thread_artifact_baseline_entries (
  thread_id     TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  logical_path  TEXT NOT NULL,
  mtime_ms      INTEGER NOT NULL,
  size_bytes    INTEGER NOT NULL,
  content_hash  TEXT,
  PRIMARY KEY (thread_id, logical_path)
);

CREATE TABLE IF NOT EXISTS thread_artifacts (
  id                  TEXT PRIMARY KEY,
  thread_id           TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  logical_path        TEXT NOT NULL,
  category            TEXT,                  -- NULL for hidden non-deliverables in non-Git roots
  status              TEXT NOT NULL,         -- 'added' | 'modified' | 'deleted'
  size_bytes          INTEGER NOT NULL DEFAULT 0,
  mtime_ms            INTEGER NOT NULL DEFAULT 0,
  content_hash        TEXT,
  created_by_kind     TEXT NOT NULL,         -- 'agent' | 'human' | 'local'
  created_by_agent_id TEXT,
  created_at          INTEGER NOT NULL,
  created_turn_id     TEXT,
  created_message_id  TEXT,
  updated_by_kind     TEXT NOT NULL,
  updated_by_agent_id TEXT,
  updated_at          INTEGER NOT NULL,
  latest_turn_id      TEXT,
  latest_message_id   TEXT,
  dismissed           INTEGER NOT NULL DEFAULT 0,
  UNIQUE(thread_id, logical_path)
);

CREATE INDEX IF NOT EXISTS idx_thread_artifacts_thread_updated
  ON thread_artifacts(thread_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS thread_artifact_events (
  id          TEXT PRIMARY KEY,
  artifact_id TEXT NOT NULL REFERENCES thread_artifacts(id) ON DELETE CASCADE,
  thread_id   TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  turn_id     TEXT,
  message_id  TEXT,
  author_kind TEXT NOT NULL,
  agent_id    TEXT,
  action      TEXT NOT NULL,
  occurred_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_thread_artifact_events_artifact
  ON thread_artifact_events(artifact_id, occurred_at ASC);
CREATE INDEX IF NOT EXISTS idx_thread_artifact_events_thread
  ON thread_artifact_events(thread_id, turn_id);
    `)
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (45, ?)').run(
      Date.now()
    )
  })
}
