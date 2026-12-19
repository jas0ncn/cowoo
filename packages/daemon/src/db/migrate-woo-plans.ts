import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateWooPlans(db: DatabaseSync) {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version=56').get()) return
    db.exec(`CREATE TABLE woo_plans(
      id TEXT PRIMARY KEY, creation_key TEXT NOT NULL UNIQUE, input_json TEXT NOT NULL,
      data TEXT NOT NULL CHECK(json_valid(data)),
      kind TEXT AS (json_extract(data,'$.kind')),
      status TEXT AS (json_extract(data,'$.status')),
      revision INTEGER AS (json_extract(data,'$.revision')),
      wake_at INTEGER AS (coalesce(json_extract(data,'$.snoozedUntil'),
        CASE WHEN kind='follow_up' THEN json_extract(data,'$.nextCheckAt')
        ELSE json_extract(data,'$.dueAt')-CASE WHEN json_extract(data,'$.lastAdvanceAt') IS json_extract(data,'$.dueAt')
          THEN 0 ELSE json_extract(data,'$.advanceMinutes')*60000 END END))
    );
    CREATE INDEX woo_plan_schedule ON woo_plans(kind,status,wake_at);
    CREATE TABLE woo_plan_events(
      plan_id TEXT NOT NULL REFERENCES woo_plans(id), revision INTEGER NOT NULL, at INTEGER NOT NULL,
      action TEXT NOT NULL, detail TEXT NOT NULL, PRIMARY KEY(plan_id,revision)
    );
    CREATE TABLE woo_notifications(
      occurrence TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES woo_plans(id),
      message_id TEXT UNIQUE NOT NULL, scheduled_at INTEGER NOT NULL, delivered_at INTEGER NOT NULL, read_at INTEGER
    );`)
    db.prepare('INSERT INTO schema_migrations(version,applied_at) VALUES(56,?)').run(Date.now())
  })
}
