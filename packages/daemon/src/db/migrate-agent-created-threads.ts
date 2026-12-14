import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateAgentCreatedThreads(db: DatabaseSync): void {
  withTransaction(db, () => {
    // Legacy databases can record v27 without the agent-created thread schema.
    if (
      !db
        .prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name = 'thread_origin_json'")
        .get()
    ) {
      db.exec('ALTER TABLE messages ADD COLUMN thread_origin_json TEXT')
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_thread_creations (
        source_turn_id TEXT NOT NULL,
        invocation_id TEXT NOT NULL,
        created_thread_id TEXT NOT NULL,
        PRIMARY KEY (source_turn_id, invocation_id)
      );
      INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (27, unixepoch() * 1000);
    `)
  })
}
