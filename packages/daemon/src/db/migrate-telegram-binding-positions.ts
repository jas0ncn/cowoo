import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateTelegramBindingPositions(db: DatabaseSync): void {
  const applied = db.prepare('SELECT 1 FROM schema_migrations WHERE version = 71')
  if (applied.get()) return
  const { foreign_keys } = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }
  // Rebuild the referenced binding table without cascading deletes through its child tables.
  db.exec('PRAGMA foreign_keys = OFF')
  try {
    withTransaction(db, () => {
      if (applied.get()) return
      db.exec(`
        CREATE TABLE telegram_bindings_v71 (
          id TEXT PRIMARY KEY,
          chat_id TEXT NOT NULL,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          revision INTEGER NOT NULL DEFAULT 1,
          owner_revision INTEGER NOT NULL,
          bound_at INTEGER NOT NULL,
          fallback_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
          chat_json TEXT NOT NULL,
          issue_json TEXT
        );
        INSERT INTO telegram_bindings_v71
          (id, chat_id, project_id, revision, owner_revision, bound_at, fallback_agent_id, chat_json, issue_json)
        SELECT id, chat_id, project_id, revision, owner_revision, bound_at, fallback_agent_id, chat_json, issue_json
          FROM telegram_bindings ORDER BY rowid;
        DROP TABLE telegram_bindings;
        ALTER TABLE telegram_bindings_v71 RENAME TO telegram_bindings;
        CREATE INDEX telegram_bindings_chat ON telegram_bindings(chat_id);

        CREATE TABLE telegram_binding_positions (
          chat_id TEXT NOT NULL,
          position_key TEXT NOT NULL,
          binding_id TEXT UNIQUE REFERENCES telegram_bindings(id) ON DELETE SET NULL,
          PRIMARY KEY (chat_id, position_key)
        );
        INSERT INTO telegram_binding_positions (chat_id, position_key, binding_id)
        SELECT chat_id, '', id FROM telegram_bindings;
      `)
      for (const table of [
        'telegram_bindings',
        'telegram_binding_positions',
        'telegram_binding_bots',
        'telegram_join_requests',
        'telegram_grants'
      ]) {
        if (db.prepare(`PRAGMA foreign_key_check(${table})`).get())
          throw new Error(`Foreign key violation in ${table} after Telegram binding migration.`)
      }
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (71, ?)').run(
        Date.now()
      )
    })
  } finally {
    if (foreign_keys) db.exec('PRAGMA foreign_keys = ON')
  }
}
