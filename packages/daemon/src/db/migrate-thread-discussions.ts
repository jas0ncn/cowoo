import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateThreadDiscussions(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (
      db.prepare('SELECT 1 FROM schema_migrations WHERE version = 46').get() &&
      db
        .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'thread_discussions'")
        .get() &&
      db
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'discussion_messages'"
        )
        .get()
    )
      return

    db.exec(`
CREATE TABLE IF NOT EXISTS thread_discussions (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  initiator_agent_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  participants_json TEXT NOT NULL,
  anchor_message_id TEXT,
  summary_message_id TEXT,
  closed_by_agent_id TEXT,
  message_count INTEGER NOT NULL DEFAULT 0,
  heartbeat_count INTEGER NOT NULL DEFAULT 0,
  waiting_for_human INTEGER NOT NULL DEFAULT 0,
  guard_reason TEXT,
  guard_approved_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_thread_discussions_single_active
  ON thread_discussions(thread_id)
  WHERE status IN ('open', 'paused_guard');

CREATE INDEX IF NOT EXISTS idx_thread_discussions_thread_created
  ON thread_discussions(thread_id, created_at);

CREATE TABLE IF NOT EXISTS discussion_messages (
  id TEXT PRIMARY KEY,
  discussion_id TEXT NOT NULL REFERENCES thread_discussions(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL,
  from_agent_id TEXT NOT NULL,
  to_agent_id TEXT NOT NULL,
  pair_key TEXT NOT NULL,
  content TEXT NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'queued',
  invocation_id TEXT,
  created_at INTEGER NOT NULL,
  dispatched_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_discussion_messages_disc_created
  ON discussion_messages(discussion_id, created_at);

CREATE INDEX IF NOT EXISTS idx_discussion_messages_pending_delivery
  ON discussion_messages(thread_id, delivery_status, created_at);
    `)
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (46, ?)').run(
      Date.now()
    )
  })

  withTransaction(db, () => {
    if (
      !db
        .prepare(
          "SELECT 1 FROM pragma_table_info('messages') WHERE name = 'discussion_notice_json'"
        )
        .get()
    ) {
      db.exec('ALTER TABLE messages ADD COLUMN discussion_notice_json TEXT')
    }
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (47, ?)').run(
      Date.now()
    )
  })

  withTransaction(db, () => {
    if (
      !db
        .prepare(
          "SELECT 1 FROM pragma_table_info('thread_discussions') WHERE name = 'guard_approved_at'"
        )
        .get()
    ) {
      db.exec('ALTER TABLE thread_discussions ADD COLUMN guard_approved_at INTEGER')
    }
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (49, ?)').run(
      Date.now()
    )
  })
}
