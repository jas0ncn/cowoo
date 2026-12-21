import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateAgentSwitchHandoffs(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (
      !db
        .prepare(
          "SELECT 1 FROM pragma_table_info('messages') WHERE name = 'agent_switch_notice_json'"
        )
        .get()
    ) {
      db.exec('ALTER TABLE messages ADD COLUMN agent_switch_notice_json TEXT')
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_session_handoffs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL,
        turn_id TEXT NOT NULL,
        previous_native_session_id TEXT NOT NULL,
        previous_engine TEXT NOT NULL,
        previous_engine_name TEXT NOT NULL,
        previous_transport TEXT,
        previous_model_known INTEGER NOT NULL DEFAULT 0,
        previous_model_id TEXT,
        previous_model_label TEXT,
        next_engine TEXT NOT NULL,
        next_engine_name TEXT NOT NULL,
        next_model_id TEXT,
        next_model_label TEXT,
        next_native_session_id TEXT,
        history_cutoff_message_id TEXT,
        history_injected INTEGER NOT NULL DEFAULT 0,
        history_truncated INTEGER NOT NULL DEFAULT 0,
        ref_token TEXT NOT NULL UNIQUE,
        notice_message_id TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        confirmed_at INTEGER,
        completed_at INTEGER,
        UNIQUE(thread_id, agent_id, turn_id)
      );

      CREATE INDEX IF NOT EXISTS idx_agent_session_handoffs_thread_agent
        ON agent_session_handoffs(thread_id, agent_id, created_at);

      CREATE TABLE IF NOT EXISTS thread_agent_runtime_snapshots (
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL,
        engine TEXT NOT NULL,
        engine_name TEXT NOT NULL,
        model_id TEXT,
        model_label TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (thread_id, agent_id)
      );
    `)

    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      51,
      Date.now()
    )
  })
}
