import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { migrateBranchSessions } from './migrate-branch-sessions.js'

it.each([false, true])(
  'finishes a turn after upgrading version 30 (existing checkpoints: %s)',
  (existing) => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec(`CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER);
      INSERT INTO schema_migrations VALUES (30, 0);
      CREATE TABLE messages (id TEXT PRIMARY KEY, status TEXT);
      INSERT INTO messages VALUES ('reply', 'streaming');`)
      if (existing) {
        db.exec(`ALTER TABLE messages ADD COLUMN native_turn_id TEXT;
        ALTER TABLE messages ADD COLUMN checkpoint_sid TEXT;
        ALTER TABLE messages ADD COLUMN checkpoint_engine TEXT;
        UPDATE messages SET native_turn_id = 'previous';`)
      }
      migrateBranchSessions(db)
      migrateBranchSessions(db)
      expect(db.prepare('SELECT native_turn_id FROM messages').get()?.native_turn_id).toBe(
        existing ? 'previous' : null
      )
      db.exec(
        "UPDATE messages SET status = 'done', native_turn_id = 'turn', checkpoint_sid = 'session', checkpoint_engine = 'codex'"
      )
      expect(db.prepare('SELECT status FROM messages').get()?.status).toBe('done')
    } finally {
      db.close()
    }
  }
)
