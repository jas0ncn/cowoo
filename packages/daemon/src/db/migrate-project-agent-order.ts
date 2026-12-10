import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateProjectAgentOrder(db: DatabaseSync): void {
  withTransaction(db, () => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS project_agent_orders (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        agent_id   TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        position   INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (project_id, agent_id)
      );

      CREATE INDEX IF NOT EXISTS idx_project_agent_orders_project_pos
        ON project_agent_orders(project_id, position, agent_id);
    `)
    db.prepare('INSERT OR IGNORE INTO schema_migrations VALUES (26, ?)').run(Date.now())
  })
}
