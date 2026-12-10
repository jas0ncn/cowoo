import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { CowooDatabase } from './cowoo-database.js'
import { migrateAgentGrowth } from './migrate-agent-growth.js'

const EXPECTED_TABLES = [
  'agent_asset_revisions',
  'agent_growth_events',
  'local_skill_usage',
  'system_agent_sessions',
  'thread_distillation_state'
]

const EXPECTED_INDEXES = [
  'idx_asset_revisions_agent',
  'idx_asset_revisions_event',
  'idx_distillation_pending',
  'idx_growth_events_agent',
  'idx_growth_events_created',
  'idx_local_skill_usage_owner',
  'idx_local_skill_usage_scope',
  'idx_system_sessions_agent',
  'idx_system_sessions_started'
]

describe('migrateAgentGrowth', () => {
  it('creates all growth tables and indexes idempotently', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER);')

      migrateAgentGrowth(db)
      migrateAgentGrowth(db)

      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as Array<{ name: string }>
      expect(tables.map((row) => row.name)).toEqual(expect.arrayContaining(EXPECTED_TABLES))

      const indexes = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
        .all() as Array<{ name: string }>
      expect(indexes.map((row) => row.name)).toEqual(expect.arrayContaining(EXPECTED_INDEXES))

      expect(db.prepare('SELECT version FROM schema_migrations WHERE version = 37').get()).toEqual({
        version: 37
      })

      db.prepare(
        `INSERT INTO agent_growth_events (
          id, project_id, agent_id, thread_id, kind, trigger_source, title, summary, metadata_json, created_at
        ) VALUES ('ev1', 'p1', 'a1', 't1', 'distilled', 'manual', 'Title', 'Summary', '{}', 1000)`
      ).run()

      db.exec('DELETE FROM schema_migrations WHERE version = 37')
      migrateAgentGrowth(db)

      expect(db.prepare("SELECT id FROM agent_growth_events WHERE id = 'ev1'").get()).toEqual({
        id: 'ev1'
      })
      expect(db.prepare('SELECT version FROM schema_migrations WHERE version = 37').get()).toEqual({
        version: 37
      })
    } finally {
      db.close()
    }
  })

  it('adds recovery and identity fields to an existing growth database', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER);')
      migrateAgentGrowth(db)
      db.exec(`
        ALTER TABLE agent_growth_events DROP COLUMN apply_owner_pid;
        ALTER TABLE agent_asset_revisions DROP COLUMN before_scope_summary;
        ALTER TABLE agent_asset_revisions DROP COLUMN after_scope_summary;
        DELETE FROM schema_migrations WHERE version = 38;
        INSERT INTO agent_growth_events (
          id, agent_id, kind, trigger_source, title, summary, metadata_json, created_at
        ) VALUES ('old-event', 'a1', 'distilled', 'manual', 'Title', 'Summary', '{}', 1);
      `)
      migrateAgentGrowth(db)
      migrateAgentGrowth(db)
      expect(
        db.prepare('SELECT apply_owner_pid FROM agent_growth_events WHERE id = ?').get('old-event')
      ).toEqual({ apply_owner_pid: null })
      expect(db.prepare('SELECT version FROM schema_migrations WHERE version = 38').get()).toEqual({
        version: 38
      })
    } finally {
      db.close()
    }
  })

  it('runs automatically through CowooDatabase post-core migrations', () => {
    const cowooDb = new CowooDatabase(':memory:')
    try {
      const tables = cowooDb.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as Array<{ name: string }>
      expect(tables.map((row) => row.name)).toEqual(expect.arrayContaining(EXPECTED_TABLES))

      const indexes = cowooDb.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
        .all() as Array<{ name: string }>
      expect(indexes.map((row) => row.name)).toEqual(expect.arrayContaining(EXPECTED_INDEXES))

      expect(
        cowooDb.db.prepare('SELECT version FROM schema_migrations WHERE version = 37').get()
      ).toEqual({ version: 37 })
    } finally {
      cowooDb.close()
    }
  })
})
