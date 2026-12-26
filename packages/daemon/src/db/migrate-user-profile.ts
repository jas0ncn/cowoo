import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateUserProfile(db: DatabaseSync) {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 63').get()) return
    db.exec(`
      CREATE TABLE user_profile (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        markdown TEXT NOT NULL DEFAULT '',
        manifest_json TEXT NOT NULL DEFAULT '{"sections":[]}',
        revision INTEGER NOT NULL DEFAULT 0,
        content_hash TEXT NOT NULL DEFAULT '',
        input_hash TEXT NOT NULL DEFAULT '',
        source_epoch INTEGER NOT NULL DEFAULT 0,
        generated_at INTEGER,
        updated_at INTEGER,
        dirty_at INTEGER,
        force_at INTEGER,
        next_attempt_at INTEGER,
        last_error TEXT
      );
      INSERT INTO user_profile (id) VALUES (1);
    `)
    db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (63, ?)').run(Date.now())
  })
}

export function migrateUserProfileHistory(db: DatabaseSync) {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 64').get()) return
    db.exec(`
      CREATE TABLE user_profile_revisions (
        revision INTEGER PRIMARY KEY,
        markdown TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        input_hash TEXT NOT NULL,
        source_epoch INTEGER NOT NULL,
        generated_at INTEGER,
        updated_at INTEGER,
        created_at INTEGER NOT NULL,
        reason TEXT NOT NULL
      );
      CREATE INDEX idx_user_profile_revisions_created
        ON user_profile_revisions(created_at DESC, revision DESC);
      INSERT OR IGNORE INTO user_profile_revisions(
        revision,markdown,manifest_json,content_hash,input_hash,source_epoch,
        generated_at,updated_at,created_at,reason
      )
      SELECT revision,markdown,manifest_json,content_hash,input_hash,source_epoch,
        generated_at,updated_at,COALESCE(updated_at,generated_at,CAST(strftime('%s','now') AS INTEGER)*1000),
        'distilled'
      FROM user_profile WHERE id=1 AND revision>0;
    `)
    db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (64, ?)').run(Date.now())
  })
}

export function migrateWorkHabits(db: DatabaseSync) {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version=65').get()) return
    db.exec(`CREATE TABLE profile_observations (
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    habit TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    evidence_hash TEXT NOT NULL,
    observed_at INTEGER NOT NULL,
    PRIMARY KEY(message_id,habit)
  );
  CREATE INDEX profile_observations_recent ON profile_observations(observed_at DESC);
  CREATE TABLE profile_choices (
    subject TEXT PRIMARY KEY,
    visibility TEXT NOT NULL CHECK(visibility IN ('woo','lead','team','forgotten')),
    updated_at INTEGER NOT NULL
  );`)
    db.prepare('INSERT INTO schema_migrations VALUES(65,?)').run(Date.now())
  })
}
