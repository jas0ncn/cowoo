import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CowooDatabase } from './cowoo-database.js'
import { migrateWeixinConnector } from './migrate-weixin-connector.js'
import { LATEST_SCHEMA_VERSION } from './post-core-migrations.js'

describe('CowooDatabase', () => {
  it('repairs missing Weixin tables even when a Woo preview already recorded v52', () => {
    const database = new CowooDatabase(':memory:')
    const { db } = database
    try {
      const marker = db.prepare('SELECT applied_at FROM schema_migrations WHERE version = 52')
      const before = marker.get()
      expect(before).toBeDefined()
      db.exec('DROP TABLE weixin_connector_account; DROP TABLE weixin_connector_sessions')
      migrateWeixinConnector(db)
      expect(db.prepare('SELECT * FROM weixin_connector_account').all()).toEqual([])
      expect(db.prepare('SELECT * FROM weixin_connector_sessions').all()).toEqual([])
      expect(marker.get()).toEqual(before)
    } finally {
      database.close()
    }
  })

  it('separates Woo preview slots from mainline handoffs and Weixin on upgrade', () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-woo-slots-'))
    const path = join(root, 'existing.db')
    try {
      const old = new CowooDatabase(path)
      try {
        old.db.exec(`
          UPDATE threads SET title='Retained' WHERE id='cowoo-chief-main';
          DROP TABLE weixin_connector_account;
          DROP TABLE agent_session_handoffs;
          DELETE FROM schema_migrations WHERE version IN (51,52);
          UPDATE schema_migrations SET version=version-9 WHERE version IN (60,61);
        `)
      } finally {
        old.close()
      }
      for (let n = 0; n < 2; n++) {
        const upgraded = new CowooDatabase(path)
        try {
          expect(
            upgraded.db.prepare("SELECT title FROM threads WHERE id='cowoo-chief-main'").get()
              ?.title
          ).toBe('Retained')
          expect(
            upgraded.db
              .prepare(
                "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('weixin_connector_account','agent_session_handoffs','woo_turns','woo_work_operations')"
              )
              .get()?.n
          ).toBe(4)
        } finally {
          upgraded.close()
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('upgrades Woo preview migration numbers without recreating the reserved session', () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-woo-upgrade-'))
    const path = join(root, 'preview.db')
    try {
      const preview = new CowooDatabase(path)
      try {
        preview.db.exec(`
          UPDATE threads SET title = 'Retained' WHERE id = 'cowoo-chief-main';
          DROP INDEX idx_messages_streaming;
          ALTER TABLE messages DROP COLUMN streaming_owner_id;
          ALTER TABLE messages DROP COLUMN streaming_owner_pid;
          DELETE FROM schema_migrations WHERE version BETWEEN 44 AND 46;
          DELETE FROM schema_migrations WHERE version IN (51,52);
          UPDATE schema_migrations SET version = CASE version WHEN 60 THEN 44 WHEN 61 THEN 45 ELSE 46 END WHERE version IN (60,61,53);
        `)
      } finally {
        preview.close()
      }
      const upgraded = new CowooDatabase(path)
      try {
        expect(
          upgraded.db.prepare("SELECT title FROM threads WHERE id = 'cowoo-chief-main'").get()
        ).toEqual({ title: 'Retained' })
        expect(
          upgraded.db
            .prepare('SELECT streaming_owner_id, streaming_owner_pid FROM messages LIMIT 1')
            .all()
        ).toEqual([])
        expect(
          upgraded.db
            .prepare(
              'SELECT count(*) AS count FROM schema_migrations WHERE version IN (44,45,46,51,52,53,60,61)'
            )
            .get()
        ).toEqual({ count: 8 })
      } finally {
        upgraded.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('initializes all core tables and cascades deletes cleanly', () => {
    const cowooDb = new CowooDatabase(':memory:')
    try {
      const tables = cowooDb.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as Array<{ name: string }>
      const names = tables.map((t) => t.name)

      expect(names).toEqual(
        expect.arrayContaining([
          'projects',
          'agents',
          'project_global_agents',
          'threads',
          'thread_agent_sessions',
          'messages',
          'handoff_events',
          'schema_migrations'
        ])
      )

      const now = Date.now()
      cowooDb.db
        .prepare(
          "INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at) VALUES ('p1', 'Demo', '[]', 'local', ?, ?)"
        )
        .run(now, now)
      cowooDb.db
        .prepare(
          "INSERT INTO threads (id, project_id, title, workspace_mode, worktrees_json, status, created_at, updated_at) VALUES ('t1', 'p1', 'Feature', 'local', '[]', 'idle', ?, ?)"
        )
        .run(now, now)
      cowooDb.db
        .prepare(
          "INSERT INTO messages (id, thread_id, sender_type, content, created_at) VALUES ('m1', 't1', 'user', 'hi', ?)"
        )
        .run(now)

      cowooDb.db.prepare("DELETE FROM projects WHERE id = 'p1'").run()

      const remainingThreads = cowooDb.db
        .prepare("SELECT COUNT(*) AS count FROM threads WHERE project_id = 'p1'")
        .get() as { count: number }
      const remainingMessages = cowooDb.db
        .prepare('SELECT COUNT(*) AS count FROM messages')
        .get() as { count: number }
      expect(remainingThreads.count).toBe(0)
      expect(remainingMessages.count).toBe(0)
    } finally {
      cowooDb.close()
    }
  })

  it('preserves legacy run history and pauses automations until an agent is selected', () => {
    const directory = mkdtempSync(join(tmpdir(), 'cowoo-reasoning-migration-'))
    const path = join(directory, 'cowoo.db')
    try {
      const legacy = new CowooDatabase(path)
      try {
        legacy.db.exec(`
          ALTER TABLE agents DROP COLUMN reasoning_json;
          ALTER TABLE automations DROP COLUMN agent_id;
          ALTER TABLE automations ADD COLUMN engine TEXT NOT NULL DEFAULT 'codex';
          ALTER TABLE automations ADD COLUMN model TEXT;
          DELETE FROM schema_migrations WHERE version IN (16, 18);
          INSERT INTO agents (id, scope, name, engine, transport, model, created_at, updated_at)
          VALUES ('agent', 'global', 'Agent', 'codex', 'codex-app-server', 'existing', 1, 1);
          INSERT INTO automations (id, name, prompt, engine, model, schedule, next_run_at, created_at, updated_at)
          VALUES ('automation', 'Task', 'Review', 'codex', 'existing', '@daily', 2, 1, 1);
          INSERT INTO automation_runs (id, automation_id, status, output, started_at)
          VALUES ('run', 'automation', 'done', 'Finished', 1);
        `)
      } finally {
        legacy.close()
      }

      const migrated = new CowooDatabase(path)
      try {
        expect(
          migrated.db.prepare("SELECT model, reasoning_json FROM agents WHERE id = 'agent'").get()
        ).toEqual({
          model: 'existing',
          reasoning_json: null
        })
        expect(
          migrated.db.prepare('SELECT enabled, next_run_at, agent_id FROM automations').get()
        ).toEqual({
          enabled: 0,
          next_run_at: null,
          agent_id: null
        })
        expect(migrated.db.prepare('SELECT output FROM automation_runs').get()).toEqual({
          output: 'Finished'
        })
        expect(migrated.db.prepare('SELECT run_context, thread_id FROM automations').get()).toEqual(
          { run_context: null, thread_id: null }
        )
      } finally {
        migrated.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('backfills each thread last user message time from existing messages', () => {
    const directory = mkdtempSync(join(tmpdir(), 'cowoo-user-activity-migration-'))
    const path = join(directory, 'cowoo.db')
    try {
      const legacy = new CowooDatabase(path)
      try {
        legacy.db.exec(`
          ALTER TABLE threads DROP COLUMN last_user_message_at;
          DELETE FROM schema_migrations WHERE version = 23;
          INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at) VALUES ('p', 'Demo', '[]', 'local', 1, 1);
          INSERT INTO threads (id, project_id, title, status, created_at, updated_at)
          VALUES ('task', 'p', 'Task', 'idle', 1, 1), ('empty', 'p', 'Empty', 'idle', 1, 1);
          INSERT INTO messages (id, thread_id, sender_type, created_at)
          VALUES ('u1', 'task', 'user', 5), ('a1', 'task', 'agent', 9), ('u2', 'task', 'user', 7);
        `)
      } finally {
        legacy.close()
      }

      const migrated = new CowooDatabase(path)
      try {
        expect(
          migrated.db
            .prepare(
              "SELECT id, last_user_message_at FROM threads WHERE project_id = 'p' ORDER BY id"
            )
            .all()
        ).toEqual([
          { id: 'empty', last_user_message_at: null },
          { id: 'task', last_user_message_at: 7 }
        ])
      } finally {
        migrated.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('requeues legacy manual handoffs and preserves pauses in automatic threads', () => {
    const directory = mkdtempSync(join(tmpdir(), 'cowoo-relay-migration-'))
    const path = join(directory, 'cowoo.db')
    try {
      const legacy = new CowooDatabase(path)
      try {
        legacy.db.exec(`
          ALTER TABLE threads ADD COLUMN auto_relay INTEGER NOT NULL DEFAULT 1;
          DELETE FROM schema_migrations WHERE version = 7;
          INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at) VALUES ('p', 'Demo', '[]', 'local', 1, 1);
          INSERT INTO threads (id, project_id, title, status, auto_relay, created_at, updated_at)
          VALUES ('manual', 'p', 'Manual', 'paused_guard', 0, 1, 1),
                 ('guarded', 'p', 'Guarded', 'paused_guard', 1, 1, 1);
          INSERT INTO messages (id, thread_id, sender_type, created_at)
          VALUES ('m1', 'manual', 'agent', 1), ('m2', 'guarded', 'agent', 1);
          INSERT INTO handoff_events
            (id, thread_id, source_message_id, from_agent_id, to_agent_id, pair_key, title, content, refs_json, status, created_at)
          VALUES ('h1', 'manual', 'm1', 'a', 'b', 'a:b', 'Task', 'Work', '[]', 'pending_confirm', 1),
                 ('h2', 'guarded', 'm2', 'a', 'b', 'a:b', 'Task', 'Work', '[]', 'pending_confirm', 1);
        `)
      } finally {
        legacy.close()
      }

      const migrated = new CowooDatabase(path)
      try {
        expect(migrated.db.prepare('SELECT status FROM handoff_events ORDER BY id').all()).toEqual([
          { status: 'queued' },
          { status: 'pending_confirm' }
        ])
        expect(
          migrated.db.prepare("SELECT status FROM threads WHERE project_id = 'p' ORDER BY id").all()
        ).toEqual([{ status: 'paused_guard' }, { status: 'idle' }])
        expect(migrated.db.prepare('PRAGMA table_info(threads)').all()).not.toContainEqual(
          expect.objectContaining({ name: 'auto_relay' })
        )
      } finally {
        migrated.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('applies migration v25 idempotently to index terminal agent completions', () => {
    const directory = mkdtempSync(join(tmpdir(), 'cowoo-dm-index-migration-'))
    const path = join(directory, 'cowoo.db')
    try {
      const first = new CowooDatabase(path)
      try {
        const idx = first.db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_messages_agent_terminal_completion'"
          )
          .get() as { name: string } | undefined
        expect(idx?.name).toBe('idx_messages_agent_terminal_completion')
        expect(
          first.db.prepare('SELECT version FROM schema_migrations WHERE version = 25').get()
        ).toEqual({ version: 25 })
      } finally {
        first.close()
      }

      // Reopen and also simulate re-running migration v25 when index already exists.
      const second = new CowooDatabase(path)
      try {
        second.db.exec('DELETE FROM schema_migrations WHERE version = 25')
      } finally {
        second.close()
      }

      const third = new CowooDatabase(path)
      try {
        expect(
          third.db.prepare('SELECT version FROM schema_migrations WHERE version = 25').get()
        ).toEqual({ version: 25 })
      } finally {
        third.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('applies migration v34 idempotently to index pending_confirm handoffs', () => {
    const directory = mkdtempSync(join(tmpdir(), 'cowoo-handoff-index-migration-'))
    const path = join(directory, 'cowoo.db')
    try {
      const first = new CowooDatabase(path)
      try {
        const idx = first.db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_handoff_pending_confirm'"
          )
          .get() as { name: string } | undefined
        expect(idx?.name).toBe('idx_handoff_pending_confirm')
        expect(
          first.db.prepare('SELECT version FROM schema_migrations WHERE version = 34').get()
        ).toEqual({ version: 34 })
      } finally {
        first.close()
      }

      const second = new CowooDatabase(path)
      try {
        second.db.exec('DELETE FROM schema_migrations WHERE version = 34')
      } finally {
        second.close()
      }

      const third = new CowooDatabase(path)
      try {
        expect(
          third.db.prepare('SELECT version FROM schema_migrations WHERE version = 34').get()
        ).toEqual({ version: 34 })
      } finally {
        third.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('tracks LATEST_SCHEMA_VERSION across all applied migrations', () => {
    const database = new CowooDatabase(':memory:')
    try {
      const maxVersion = database.db
        .prepare('SELECT MAX(version) AS version FROM schema_migrations')
        .get() as { version: number }
      expect(maxVersion.version).toBe(LATEST_SCHEMA_VERSION)
    } finally {
      database.close()
    }
  })
})
