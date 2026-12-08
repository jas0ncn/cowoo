import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateLocalThreadWorkspace(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 24').get()) return
    const columns = db.prepare('PRAGMA table_info(threads)').all() as Array<{ name?: string }>
    if (!columns.some((col) => col.name === 'local_workspace_subpath')) {
      db.exec('ALTER TABLE threads ADD COLUMN local_workspace_subpath TEXT')
    }
    db.prepare('INSERT INTO schema_migrations VALUES (24, ?)').run(Date.now())
  })
}
