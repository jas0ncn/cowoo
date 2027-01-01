import type { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { CowooDatabase } from './cowoo-database.js'
import { runPostCoreMigrations } from './post-core-migrations.js'

function restoreMainDatabase(db: DatabaseSync) {
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name GLOB 'telegram_*'")
    .all()
  db.exec('PRAGMA foreign_keys = OFF')
  for (const table of tables) db.exec(`DROP TABLE "${table.name}"`)
  db.exec('PRAGMA foreign_keys = ON; DELETE FROM schema_migrations WHERE version >= 67')
}

function restorePreview(db: DatabaseSync, version: number) {
  // Stop after the last migration available to this preview, then restore its original numbering.
  if (version < 71) {
    db.exec(`CREATE TEMP TRIGGER stop_preview BEFORE INSERT ON schema_migrations
      WHEN NEW.version = ${version + 2} BEGIN SELECT RAISE(ABORT, 'end of preview'); END`)
    expect(() => runPostCoreMigrations(db)).toThrow('end of preview')
    db.exec('DROP TRIGGER stop_preview')
  } else {
    runPostCoreMigrations(db)
  }
  db.exec(`
    DROP TABLE thread_artifact_revisions;
    ALTER TABLE messages DROP COLUMN artifact_selections_json;
    DELETE FROM schema_migrations WHERE version = 66;
    UPDATE telegram_settings SET owner_revision = 12, owner_json = '{"userId":"123"}';
    INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at)
      VALUES ('p', 'Preview', '[]', 'local', 1, 1);
    INSERT INTO telegram_bindings (id, chat_id, project_id, owner_revision, bound_at, chat_json)
      VALUES ('existing', '-123', 'p', 12, 1, '{}');
  `)
  if (version >= 70) {
    db.exec("INSERT INTO telegram_binding_positions VALUES ('-123', 'topic:9', 'existing')")
  }
  const move = db.prepare(
    'UPDATE schema_migrations SET version = ?, applied_at = ? WHERE version = ?'
  )
  for (let marker = 66; marker <= version; marker++) move.run(marker, marker, marker + 1)
}

it.each(['clean', 'main', 66, 67, 68, 69, 70, 71] as const)(
  'upgrades %s to both Artifact Studio and Telegram without replaying completed migrations',
  (source) => {
    const database = new CowooDatabase(':memory:')
    const { db } = database
    try {
      if (source !== 'clean') restoreMainDatabase(db)
      if (typeof source === 'number') restorePreview(db, source)
      if (source === 'main')
        db.exec('UPDATE schema_migrations SET applied_at = 123 WHERE version = 66')

      runPostCoreMigrations(db)
      runPostCoreMigrations(db)

      const markers = db
        .prepare(
          'SELECT version, applied_at FROM schema_migrations WHERE version >= 66 ORDER BY version'
        )
        .all()
      expect(markers.map((row) => row.version)).toEqual([66, 67, 68, 69, 70, 71, 72])
      if (source === 'main') expect(markers[0]?.applied_at).toBe(123)
      if (typeof source === 'number') {
        expect(markers.slice(1, source - 64).map((row) => row.applied_at)).toEqual(
          Array.from({ length: source - 65 }, (_, index) => index + 66)
        )
        expect(
          db.prepare('SELECT owner_revision, owner_json FROM telegram_settings').get()
        ).toEqual({
          owner_revision: 12,
          owner_json: '{"userId":"123"}'
        })
        expect(db.prepare('SELECT * FROM telegram_binding_positions').all()).toEqual([
          { chat_id: '-123', position_key: source >= 70 ? 'topic:9' : '', binding_id: 'existing' }
        ])
      }
      db.exec(`
        SELECT artifact_selections_json FROM messages;
        SELECT rev_num FROM thread_artifact_revisions;
        SELECT owner_elevation_pending FROM telegram_requests;
        SELECT can_delegate FROM telegram_owner_turn_grants;
        SELECT response_message_id FROM telegram_deliveries;
        SELECT message_id FROM telegram_binding_prompts;
      `)
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      database.close()
    }
  }
)
