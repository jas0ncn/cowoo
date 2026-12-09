import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateBranchSessions(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 32').get()) return

    if (
      db
        .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'pi_history_anchors'")
        .get()
    ) {
      db.exec('ALTER TABLE pi_history_anchors RENAME TO session_history_anchors')
    }
    const columns = new Set(
      db
        .prepare('PRAGMA table_info(messages)')
        .all()
        .map((row) => row.name)
    )
    for (const name of ['native_turn_id', 'checkpoint_sid', 'checkpoint_engine']) {
      if (!columns.has(name)) db.exec(`ALTER TABLE messages ADD COLUMN ${name} TEXT`)
    }
    db.prepare('INSERT INTO schema_migrations VALUES (32, ?)').run(Date.now())
  })
}
