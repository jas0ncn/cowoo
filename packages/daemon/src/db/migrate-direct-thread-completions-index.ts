import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateDirectThreadCompletionsIndex(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 25').get()) return
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_messages_agent_terminal_completion
        ON messages(thread_id, completed_at DESC)
        WHERE sender_type = 'agent' AND status IN ('done', 'error') AND completed_at IS NOT NULL;
    `)
    db.prepare('INSERT INTO schema_migrations VALUES (25, ?)').run(Date.now())
  })
}
