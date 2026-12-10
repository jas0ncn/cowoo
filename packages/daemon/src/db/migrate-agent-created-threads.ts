import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateAgentCreatedThreads(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 27').get()) return

    db.exec(`
      ALTER TABLE messages ADD COLUMN thread_origin_json TEXT;
      CREATE TABLE agent_thread_creations (
        source_turn_id TEXT NOT NULL,
        invocation_id TEXT NOT NULL,
        created_thread_id TEXT NOT NULL,
        PRIMARY KEY (source_turn_id, invocation_id)
      );
      INSERT INTO schema_migrations (version, applied_at) VALUES (27, unixepoch() * 1000);
    `)
  })
}
