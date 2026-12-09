import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateHandoffPendingIndex(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 34').get()) return
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_handoff_pending_confirm
        ON handoff_events(thread_id, id)
        WHERE status = 'pending_confirm';
    `)
    db.prepare('INSERT INTO schema_migrations VALUES (34, ?)').run(Date.now())
  })
}
