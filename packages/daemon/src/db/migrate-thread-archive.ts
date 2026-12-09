import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateThreadArchive(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 30').get()) return
    if (
      !db.prepare("SELECT 1 FROM pragma_table_info('threads') WHERE name = 'archived_at'").get()
    ) {
      db.exec('ALTER TABLE threads ADD COLUMN archived_at INTEGER')
    }
    db.exec(`
      UPDATE threads
      SET archived_at = updated_at
      WHERE status = 'archived' AND archived_at IS NULL;

      CREATE INDEX IF NOT EXISTS idx_threads_project_archived
        ON threads(project_id, archived_at DESC)
        WHERE archived_at IS NOT NULL;
    `)
    db.prepare('INSERT INTO schema_migrations VALUES (30, ?)').run(Date.now())
  })
}
