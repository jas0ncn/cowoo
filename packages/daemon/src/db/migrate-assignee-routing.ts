import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

/** Records the explicit assignee list on user messages (composer assignee row). */
export function migrateAssigneeRouting(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 22').get()) return
    db.exec("ALTER TABLE messages ADD COLUMN recipient_agent_ids_json TEXT NOT NULL DEFAULT '[]'")
    db.prepare('INSERT INTO schema_migrations VALUES (22, ?)').run(Date.now())
  })
}
