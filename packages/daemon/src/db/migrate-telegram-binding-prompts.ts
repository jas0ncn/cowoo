import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateTelegramBindingPrompts(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 72').get()) return
    db.exec(`
      CREATE TABLE telegram_binding_prompts (
        chat_id TEXT NOT NULL,
        position_key TEXT NOT NULL,
        bot_id TEXT NOT NULL REFERENCES telegram_bots(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL,
        owner_revision INTEGER NOT NULL,
        bot_generation INTEGER NOT NULL,
        sent_at INTEGER NOT NULL,
        PRIMARY KEY (chat_id, position_key, bot_id)
      );
    `)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (72, ?)').run(Date.now())
  })
}
