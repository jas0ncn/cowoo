import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

/**
 * Records when the user last sent a message into a thread so the sidebar can
 * order threads without scanning messages on every listing.
 */
export function migrateThreadUserActivity(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 23').get()) return
    db.exec('ALTER TABLE threads ADD COLUMN last_user_message_at INTEGER')
    db.exec(`
      UPDATE threads SET last_user_message_at = (
        SELECT MAX(created_at) FROM messages
        WHERE messages.thread_id = threads.id AND messages.sender_type = 'user'
      )
    `)
    db.prepare('INSERT INTO schema_migrations VALUES (23, ?)').run(Date.now())
  })
}
