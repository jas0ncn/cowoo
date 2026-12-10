import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateThreadAgentOverrides(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 33').get()) return
    const columns = new Set(
      db
        .prepare('PRAGMA table_info(threads)')
        .all()
        .map((row) => row.name)
    )
    if (!columns.has('agent_overrides_json')) {
      db.exec('ALTER TABLE threads ADD COLUMN agent_overrides_json TEXT')
    }
    db.prepare('INSERT INTO schema_migrations VALUES (33, ?)').run(Date.now())
  })
}
