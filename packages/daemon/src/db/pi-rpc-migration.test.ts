import { CHIEF_AGENT_ID } from '@cowoo/shared'
import { expect, it } from 'vitest'
import { CowooDatabase } from './cowoo-database.js'
import { migratePiRpc } from './pi-rpc-migration.js'

it('archives legacy Pi agent settings and handles atomically and keeps other ACP agents intact', () => {
  const database = new CowooDatabase(':memory:')
  const { db } = database

  try {
    db.exec(`
      DROP TABLE legacy_pi_sessions;
      DROP TABLE legacy_pi_agents;
      DELETE FROM schema_migrations WHERE version = 20;
      INSERT INTO projects (id, name, repos_json, created_at, updated_at)
        VALUES ('project', 'Project', '[]', 1, 1);
      INSERT INTO threads (id, project_id, title, created_at, updated_at)
        VALUES ('thread', 'project', 'History', 1, 1);
      INSERT INTO agents (id, scope, project_id, name, engine, transport, model, permission_mode, archived_at, created_at, updated_at) VALUES
        ('pi1', 'project', 'project', 'Pi', 'pi', 'acp', 'legacy-model', 'full-access', NULL, 1, 1),
        ('pi2', 'global', NULL, 'Archived Pi', 'pi', 'acp', NULL, NULL, 2, 1, 1),
        ('acp1', 'project', 'project', 'Other ACP', 'custom:Example', 'acp', 'other-model', 'ask', NULL, 1, 1);
      INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, content, created_at)
        VALUES ('message', 'thread', 'agent', 'pi1', 'Old reply', 1);
      INSERT INTO thread_agent_sessions VALUES
        ('thread', 'pi1', 'acp', 'pi', 'previous', 1),
        ('thread', 'acp1', 'acp', 'custom:Example', 'other', 1);
    `)

    db.exec(`
      CREATE TRIGGER simulate_migration_failure BEFORE UPDATE OF transport ON agents
      WHEN OLD.engine = 'pi' BEGIN
        SELECT RAISE(ABORT, 'simulated migration failure');
      END;
    `)
    expect(() => migratePiRpc(db)).toThrow('simulated migration failure')
    expect(
      db.prepare("SELECT native_session_id FROM thread_agent_sessions WHERE agent_id = 'pi1'").get()
    ).toEqual({ native_session_id: 'previous' })
    expect(
      db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'legacy_pi_sessions'").get()
    ).toBeUndefined()

    db.exec('DROP TRIGGER simulate_migration_failure')
    migratePiRpc(db)
    migratePiRpc(db)

    expect(
      db
        .prepare(
          'SELECT id, transport, model, permission_mode, archived_at FROM agents WHERE id != ? ORDER BY id'
        )
        .all(CHIEF_AGENT_ID)
    ).toEqual([
      {
        id: 'acp1',
        transport: 'acp',
        model: 'other-model',
        permission_mode: 'ask',
        archived_at: null
      },
      { id: 'pi1', transport: 'pi-rpc', model: null, permission_mode: null, archived_at: null },
      { id: 'pi2', transport: 'pi-rpc', model: null, permission_mode: null, archived_at: 2 }
    ])
    expect(
      db.prepare("SELECT model, permission_mode FROM legacy_pi_agents WHERE agent_id = 'pi1'").get()
    ).toEqual({ model: 'legacy-model', permission_mode: 'full-access' })
    expect(
      db.prepare('SELECT native_session_id, consent_at FROM legacy_pi_sessions').all()
    ).toEqual([{ native_session_id: 'previous', consent_at: null }])
    expect(db.prepare('SELECT native_session_id FROM thread_agent_sessions').all()).toEqual([
      { native_session_id: 'other' }
    ])
    expect(db.prepare('SELECT content FROM messages').get()).toEqual({ content: 'Old reply' })

    db.exec("DELETE FROM threads WHERE id = 'thread'")
    expect(db.prepare('SELECT * FROM legacy_pi_sessions').all()).toEqual([])
  } finally {
    database.close()
  }
})
