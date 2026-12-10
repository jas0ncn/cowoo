import { migrateAgentCreatedThreads } from './migrate-agent-created-threads.js'
import { summarizeTurnSteps, type MessageStep } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateThreadConversation(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name = 'turn_anchor'").get())
      return

    db.exec(`
      ALTER TABLE messages ADD COLUMN turn_anchor INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE messages ADD COLUMN turn_id TEXT;
      ALTER TABLE messages ADD COLUMN activity_json TEXT;
      ALTER TABLE messages ADD COLUMN publication_call_id TEXT;
      ALTER TABLE messages ADD COLUMN relay_id TEXT;
      ALTER TABLE handoff_events ADD COLUMN confirmed_at INTEGER;
      CREATE INDEX idx_handoff_dispatch_window ON handoff_events(
        thread_id, pair_key, COALESCE(dispatched_at, created_at)
      ) WHERE status = 'dispatched';
      CREATE UNIQUE INDEX idx_message_relay ON messages(relay_id) WHERE relay_id IS NOT NULL;
      CREATE UNIQUE INDEX idx_message_publication_call ON messages(turn_id, publication_call_id)
        WHERE publication_call_id IS NOT NULL;
      UPDATE messages SET turn_anchor = 1 WHERE sender_type = 'agent'
        AND (status <> 'done' OR trim(content) = '');
      UPDATE messages SET sender_type = 'system' WHERE sender_type = 'user'
        AND EXISTS (SELECT 1 FROM handoff_events h WHERE h.thread_id = messages.thread_id
          AND h.to_agent_id = messages.target_agent_id
          AND h.dispatched_at BETWEEN messages.created_at AND messages.created_at + 1000
          AND substr(messages.content, 1, 21) = 'Approved handoff to @'
          AND substr(messages.content, -length(h.title) - 2) = ': ' || h.title);
      INSERT INTO schema_migrations (version, applied_at) VALUES (29, unixepoch() * 1000);
    `)
  })
  migrateAgentCreatedThreads(db)
  migrateTurnPublicationMetadata(db)
}

export function compactHistoricalTurnSteps(db: DatabaseSync): boolean {
  const rows = db
    .prepare(`SELECT id, steps_json FROM messages
    WHERE sender_type = 'agent' AND status <> 'streaming' AND steps_json <> '[]' LIMIT 50`)
    .all() as { id: string; steps_json: string }[]
  if (!rows.length) return false

  withTransaction(db, () => {
    const update = db.prepare(
      "UPDATE messages SET activity_json = COALESCE(activity_json, ?), steps_json = '[]' WHERE id = ?"
    )
    for (const row of rows) {
      const summary = summarizeTurnSteps(JSON.parse(row.steps_json) as MessageStep[])
      update.run(JSON.stringify(summary), row.id)
    }
  })
  return true
}

function migrateTurnPublicationMetadata(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 28').get()) return
    db.exec(`ALTER TABLE messages ADD COLUMN turn_model TEXT;
        ALTER TABLE messages ADD COLUMN turn_pending INTEGER NOT NULL DEFAULT 0;
        CREATE INDEX idx_pending_publications ON messages(turn_id) WHERE turn_pending = 1;
        INSERT INTO schema_migrations (version, applied_at) VALUES (28, unixepoch() * 1000);`)
  })
}
