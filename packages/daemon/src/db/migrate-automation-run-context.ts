import type { DatabaseSync } from 'node:sqlite'

export function migrateAutomationRunContext(db: DatabaseSync): void {
  if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 36').get()) return
  db.exec(`
    ALTER TABLE automations ADD COLUMN run_context TEXT;
    ALTER TABLE automations ADD COLUMN thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL;
    ALTER TABLE automation_runs ADD COLUMN thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL;
    UPDATE automations SET enabled = 0, next_run_at = NULL;
  `)
  db.prepare('INSERT INTO schema_migrations VALUES (36, ?)').run(Date.now())
}
