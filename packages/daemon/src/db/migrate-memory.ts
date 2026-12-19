import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migrateMemory(db: DatabaseSync) {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version=57').get()) return
    db.exec(`
      CREATE TABLE memories(
        row_id INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
        data TEXT NOT NULL CHECK(json_valid(data) AND json_extract(data,'$.id') IS id),
        owner_type TEXT AS (json_extract(data,'$.ownerType')),
        owner_id TEXT AS (json_extract(data,'$.ownerId')),
        project_id TEXT AS (json_extract(data,'$.projectId')),
        entry_key TEXT AS (json_extract(data,'$.key')),
        status TEXT AS (json_extract(data,'$.status')),
        revision INTEGER AS (json_extract(data,'$.revision')),
        expires_at INTEGER AS (json_extract(data,'$.expiresAt')),
        updated_at INTEGER AS (json_extract(data,'$.updatedAt')),
        pinned INTEGER AS (json_extract(data,'$.pinned'))
      );

      CREATE UNIQUE INDEX memory_keys ON memories(owner_type,owner_id,ifnull(project_id,''),entry_key)
        WHERE entry_key IS NOT NULL AND status!='forgotten';

      CREATE INDEX memory_owner ON memories(owner_type,owner_id,status,updated_at DESC);

      CREATE INDEX memory_project ON memories(project_id,status,updated_at DESC);

      CREATE INDEX memory_expiry ON memories(expires_at) WHERE expires_at IS NOT NULL;

      CREATE TABLE memory_events(
        seq INTEGER PRIMARY KEY, memory_id TEXT NOT NULL REFERENCES memories(id),
        revision INTEGER NOT NULL, actor_hash TEXT NOT NULL, operation_hash TEXT NOT NULL,
        request_hash TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL, result TEXT NOT NULL,
        UNIQUE(actor_hash,operation_hash), UNIQUE(memory_id,revision)
      );

      CREATE TABLE memory_evidence(
        memory_id TEXT NOT NULL REFERENCES memories(id), message_id TEXT NOT NULL,
        data TEXT NOT NULL CHECK(json_valid(data)), PRIMARY KEY(memory_id,message_id)
      );

      CREATE TABLE memory_grants(
        memory_id TEXT NOT NULL REFERENCES memories(id), target TEXT NOT NULL,
        approved_revision INTEGER NOT NULL, granted_at INTEGER NOT NULL, granted_by TEXT NOT NULL,
        PRIMARY KEY(memory_id,target)
      );

      CREATE INDEX memory_audience ON memory_grants(target,memory_id);

      CREATE TABLE memory_tombstones(
        subject_hash TEXT NOT NULL, value_hash TEXT NOT NULL, cutoff INTEGER NOT NULL,
        PRIMARY KEY(subject_hash,value_hash)
      );

      CREATE TABLE memory_imports(
        source_hash TEXT PRIMARY KEY, memory_id TEXT NOT NULL REFERENCES memories(id), imported_at INTEGER NOT NULL
      );

      CREATE VIRTUAL TABLE memory_fts USING fts5(title,content);

      CREATE TRIGGER memory_insert AFTER INSERT ON memories WHEN new.status='active' BEGIN
        INSERT INTO memory_fts(rowid,title,content) VALUES(new.rowid,json_extract(new.data,'$.title'),json_extract(new.data,'$.content'));
      END;

      CREATE TRIGGER memory_update AFTER UPDATE ON memories BEGIN
        DELETE FROM memory_fts WHERE rowid=old.rowid;
        INSERT INTO memory_fts(rowid,title,content) SELECT new.rowid,json_extract(new.data,'$.title'),json_extract(new.data,'$.content') WHERE new.status='active';
      END;

      CREATE TRIGGER memory_delete AFTER DELETE ON memories BEGIN
        DELETE FROM memory_fts WHERE rowid=old.rowid;
      END;
    `)
    db.prepare('INSERT INTO schema_migrations(version,applied_at) VALUES(57,?)').run(Date.now())
  })
}
