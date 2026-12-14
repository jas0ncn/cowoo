import { CHIEF_AGENT_ID, CHIEF_THREAD_ID } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { CHIEF_STORAGE_PROJECT_ID } from '../chief/chief-identity.js'
import { withTransaction } from './row-mappers.js'

export function migrateChiefSession(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 51').get()) return
    const now = Date.now()
    db.prepare(`INSERT INTO projects (id, name, repos_json, created_at, updated_at)
      VALUES (?, 'Chief', '[]', ?, ?)`).run(CHIEF_STORAGE_PROJECT_ID, now, now)
    db.prepare(`INSERT INTO agents (id, scope, name, scope_summary, engine, transport, created_at, updated_at)
      VALUES (?, 'builtin', 'Chief', 'Coordinate work across Cowoo projects.', 'claude', 'claude-sdk', ?, ?)`).run(
      CHIEF_AGENT_ID,
      now,
      now
    )
    db.prepare(`INSERT INTO threads (id, project_id, title, direct_agent_id, hidden, created_at, updated_at)
      VALUES (?, ?, 'Chief', ?, 1, ?, ?)`).run(
      CHIEF_THREAD_ID,
      CHIEF_STORAGE_PROJECT_ID,
      CHIEF_AGENT_ID,
      now,
      now
    )
    db.exec(`CREATE TABLE chief_turns (
      id TEXT PRIMARY KEY,
      request_message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      source_thread_id TEXT,
      source_message_id TEXT,
      response_message_id TEXT REFERENCES messages(id),
      owner_update_message_id TEXT REFERENCES messages(id),
      reasoning_json TEXT,
      retried_resume INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'finished')),
      UNIQUE (source_thread_id, source_message_id)
    );
    CREATE TABLE chief_report_sources (
      request_message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      source_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      PRIMARY KEY (request_message_id, source_thread_id, agent_id)
    )`)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (51, ?)').run(now)
  })
}
