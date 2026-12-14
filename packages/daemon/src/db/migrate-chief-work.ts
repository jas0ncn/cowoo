import type { DatabaseSync } from 'node:sqlite'
import { CHIEF_AGENT_ID } from '@cowoo/shared'
import { CHIEF_STORAGE_PROJECT_ID } from '../chief/chief-identity.js'
import { withTransaction } from './row-mappers.js'

// Native group threads are hidden. Keep the triggers independent of the connector table's rebuilds.
const eligibleThread = `SELECT t.direct_agent_id FROM threads t
  WHERE t.id = NEW.thread_id AND t.hidden = 0 AND t.project_id <> '${CHIEF_STORAGE_PROJECT_ID}'`
const visibleMessage = `NEW.turn_anchor = 0 AND NEW.status = 'done' AND
  (NEW.sender_type = 'user' OR (NEW.sender_type = 'agent' AND trim(NEW.content) <> ''
    AND NEW.sender_agent_id IS NOT '${CHIEF_AGENT_ID}'))`

export function migrateChiefWork(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 52').get()) return
    db.exec(`
    CREATE TABLE IF NOT EXISTS chief_work_operations (
      request_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      operation_key TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      directory TEXT,
      result_json TEXT,
      PRIMARY KEY (request_id, kind, operation_key)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_chief_dispatch_message
      ON chief_work_operations(json_extract(result_json, '$.messageId')) WHERE kind = 'dispatch';
    CREATE TABLE IF NOT EXISTS chief_work_changes (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('message', 'direct_activity', 'handoff')),
      source_id TEXT NOT NULL,
      status TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_chief_work_changes_thread ON chief_work_changes(thread_id);

    CREATE TRIGGER IF NOT EXISTS chief_work_message_insert AFTER INSERT ON messages
    WHEN ${visibleMessage}
    BEGIN
      INSERT INTO chief_work_changes (thread_id, kind, source_id)
        SELECT NEW.thread_id, CASE WHEN direct_agent_id IS NULL THEN 'message' ELSE 'direct_activity' END,
          NEW.id FROM (${eligibleThread});
    END;
    CREATE TRIGGER IF NOT EXISTS chief_work_message_publish AFTER UPDATE OF status, content, turn_anchor ON messages
    WHEN ${visibleMessage} AND (OLD.turn_anchor <> 0 OR OLD.status <> 'done' OR
      (OLD.sender_type = 'agent' AND trim(OLD.content) = ''))
    BEGIN
      INSERT INTO chief_work_changes (thread_id, kind, source_id)
        SELECT NEW.thread_id, CASE WHEN direct_agent_id IS NULL THEN 'message' ELSE 'direct_activity' END,
          NEW.id FROM (${eligibleThread});
    END;
    CREATE TRIGGER IF NOT EXISTS chief_work_handoff_insert AFTER INSERT ON handoff_events
    WHEN NEW.from_agent_id <> '${CHIEF_AGENT_ID}' AND NEW.to_agent_id <> '${CHIEF_AGENT_ID}'
    BEGIN
      INSERT INTO chief_work_changes (thread_id, kind, source_id, status)
        SELECT NEW.thread_id, 'handoff', NEW.id, NEW.status FROM (${eligibleThread})
        WHERE direct_agent_id IS NULL;
    END;
    CREATE TRIGGER IF NOT EXISTS chief_work_handoff_update AFTER UPDATE OF status ON handoff_events
    WHEN NEW.status <> OLD.status AND NEW.from_agent_id <> '${CHIEF_AGENT_ID}' AND NEW.to_agent_id <> '${CHIEF_AGENT_ID}'
    BEGIN
      INSERT INTO chief_work_changes (thread_id, kind, source_id, status)
        SELECT NEW.thread_id, 'handoff', NEW.id, NEW.status FROM (${eligibleThread})
        WHERE direct_agent_id IS NULL;
    END;
    `)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (52, ?)').run(Date.now())
  })
}
