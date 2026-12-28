import { expect, it } from 'vitest'
import { CowooDatabase } from './cowoo-database.js'
import { runPostCoreMigrations } from './post-core-migrations.js'
import {
  createUserMessage,
  insertMessageRow,
  listThreadMessagesFromDb
} from '../chat/messages/thread-message-store.js'

it('adds v48 without discarding legacy messages and round-trips selected screen context', () => {
  const database = new CowooDatabase(':memory:')
  const { db } = database
  try {
    db.exec(`
      INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at)
      VALUES ('p', 'Demo', '[]', 'local', 1, 1);
      INSERT INTO threads (id, project_id, title, workspace_mode, worktrees_json, status, created_at, updated_at)
      VALUES ('t', 'p', 'Thread', 'local', '[]', 'idle', 1, 1);
      INSERT INTO messages (id, thread_id, sender_type, content, created_at)
      VALUES ('legacy', 't', 'user', 'Before upgrade', 1);
      ALTER TABLE messages DROP COLUMN screen_context_json;
      DELETE FROM schema_migrations WHERE version = 48;
    `)
    runPostCoreMigrations(db)
    runPostCoreMigrations(db)
    expect(db.prepare('SELECT version FROM schema_migrations WHERE version = 48').all()).toEqual([
      { version: 48 }
    ])
    const input = createUserMessage('t', 'agent', '', 2)
    input.screenContext = {
      mode: 'element',
      appName: 'Notes',
      visibleText: 'Visible text',
      bounds: { width: 40, height: 24 }
    }
    insertMessageRow(db, input)
    expect(listThreadMessagesFromDb(db, 't').map((message) => message.screenContext)).toEqual([
      undefined,
      input.screenContext
    ])
    db.prepare('UPDATE messages SET screen_context_json = ? WHERE id = ?').run(
      'invalid JSON',
      input.id
    )
    expect(listThreadMessagesFromDb(db, 't')[1]?.screenContext).toBeUndefined()
  } finally {
    database.close()
  }
})

it('initializes artifacts after an older Screen Snap preview recorded v45', () => {
  const database = new CowooDatabase(':memory:')
  const { db } = database
  try {
    db.exec(`
      INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at)
      VALUES ('p', 'Demo', '[]', 'local', 1, 1);
      INSERT INTO threads (id, project_id, title, workspace_mode, worktrees_json, status, created_at, updated_at)
      VALUES ('t', 'p', 'Thread', 'local', '[]', 'idle', 1, 1);
      DROP TABLE thread_artifact_revisions;
      DROP TABLE thread_artifact_events;
      DROP TABLE thread_artifacts;
      DROP TABLE thread_artifact_baseline_entries;
      DROP TABLE thread_artifact_baselines;
      DROP TABLE discussion_messages;
      DROP TABLE thread_discussions;
      DELETE FROM schema_migrations WHERE version IN (47, 48, 66);
    `)
    const message = createUserMessage('t', 'agent', '', 2)
    message.screenContext = { mode: 'region', appName: 'Notes', bounds: { width: 140, height: 80 } }
    insertMessageRow(db, message)
    runPostCoreMigrations(db)
    runPostCoreMigrations(db)

    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'thread_artifact%' ORDER BY name"
        )
        .all()
    ).toEqual([
      { name: 'thread_artifact_baseline_entries' },
      { name: 'thread_artifact_baselines' },
      { name: 'thread_artifact_events' },
      { name: 'thread_artifact_revisions' },
      { name: 'thread_artifacts' }
    ])
    expect(
      db
        .prepare(
          'SELECT version FROM schema_migrations WHERE version IN (45, 46, 47, 48) ORDER BY version'
        )
        .all()
    ).toEqual([{ version: 45 }, { version: 46 }, { version: 47 }, { version: 48 }])
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('discussion_messages', 'thread_discussions') ORDER BY name"
        )
        .all()
    ).toEqual([{ name: 'discussion_messages' }, { name: 'thread_discussions' }])
    expect(listThreadMessagesFromDb(db, 't')[0]?.screenContext).toEqual(message.screenContext)
  } finally {
    database.close()
  }
})
