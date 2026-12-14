import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

const VERSION = 53

// Messages live in hidden per-(coordination, project, recipient) threads; these tables only
// carry lifecycle and scope metadata, not a user-managed follow-up list.
export function migratePrivateInquiries(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(VERSION)) return
    db.exec(`
      CREATE TABLE chief_private_coordinations (
        id TEXT PRIMARY KEY,
        confidential INTEGER NOT NULL DEFAULT 0,
        request_message_id TEXT,
        state TEXT NOT NULL DEFAULT 'active'
          CHECK (state IN ('active', 'cancelled', 'superseded', 'closed')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE chief_private_sessions (
        thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
        coordination_id TEXT NOT NULL REFERENCES chief_private_coordinations(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        recipient_agent_id TEXT NOT NULL,
        allowed_thread_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        UNIQUE (coordination_id, project_id, recipient_agent_id)
      );
      CREATE TABLE chief_private_exchanges (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        thread_id TEXT NOT NULL REFERENCES chief_private_sessions(thread_id) ON DELETE CASCADE,
        request_message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        reply_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
        source_thread_ids_json TEXT NOT NULL DEFAULT '[]',
        reason TEXT,
        state TEXT NOT NULL DEFAULT 'queued'
          CHECK (state IN ('queued', 'dispatched', 'answered', 'cancelled', 'failed')),
        reply_delivered INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_chief_private_exchanges_thread ON chief_private_exchanges(thread_id, created_at);
    `)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      VERSION,
      Date.now()
    )
  })
}
