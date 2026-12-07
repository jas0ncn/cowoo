import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migratePiRpc(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 20').get()) return

    db.exec(`
      CREATE TABLE legacy_pi_agents (
        agent_id TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
        model TEXT,
        reasoning_json TEXT,
        permission_mode TEXT
      );
      CREATE TABLE legacy_pi_sessions (
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        native_session_id TEXT NOT NULL,
        consent_at INTEGER,
        PRIMARY KEY (thread_id, agent_id)
      );
      INSERT INTO legacy_pi_agents (agent_id, model, reasoning_json, permission_mode)
        SELECT id, model, reasoning_json, permission_mode FROM agents
        WHERE engine = 'pi' AND transport = 'acp';
      INSERT INTO legacy_pi_sessions (thread_id, agent_id, native_session_id)
        SELECT thread_id, agent_id, native_session_id FROM thread_agent_sessions
        WHERE engine = 'pi' AND transport = 'acp';
      DELETE FROM thread_agent_sessions WHERE engine = 'pi' AND transport = 'acp';
      UPDATE agents SET transport = 'pi-rpc', model = NULL, reasoning_json = NULL, permission_mode = NULL
        WHERE engine = 'pi' AND transport = 'acp';
    `)

    db.prepare('INSERT INTO schema_migrations VALUES (20, ?)').run(Date.now())
  })
}
