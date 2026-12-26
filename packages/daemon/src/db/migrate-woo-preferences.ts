import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateWooPreferences(db: DatabaseSync) {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 54').get()) return
    db.exec(`CREATE TABLE woo_preferences (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      preferences_json TEXT,
      revision INTEGER NOT NULL DEFAULT 0,
      shared_notes TEXT,
      draft TEXT,
      ledger_json TEXT,
      imported INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO woo_preferences (id) VALUES (1);`)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (54, ?)').run(Date.now())
  })
}
