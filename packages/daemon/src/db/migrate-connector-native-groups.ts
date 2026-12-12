import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

const VERSION = 41

const NATIVE_GROUP_SESSION_SCHEMA = `
-- 2. Per-bot isolated native-group hidden sessions (D1=A)
CREATE TABLE IF NOT EXISTS connector_native_sessions (
  id                  TEXT PRIMARY KEY,
  provider            TEXT NOT NULL,
  bot_id              TEXT NOT NULL REFERENCES connector_bots(id) ON DELETE CASCADE,
  agent_id            TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  external_chat_id    TEXT NOT NULL,
  external_thread_key TEXT NOT NULL, -- 'chat' for normal top-level, or non-empty Feishu thread_id
  trust_tier          TEXT NOT NULL DEFAULT 'owner' CHECK (trust_tier IN ('owner', 'collaborator')),
  chat_mode           TEXT NOT NULL CHECK (chat_mode IN ('chat', 'thread')),
  chat_name           TEXT NOT NULL DEFAULT '',
  thread_id           TEXT NOT NULL UNIQUE REFERENCES threads(id) ON DELETE CASCADE,
  last_active_at      INTEGER NOT NULL,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,
  UNIQUE (provider, bot_id, external_chat_id, external_thread_key, trust_tier)
);
`

const NATIVE_GROUP_SCHEMA = `
CREATE INDEX IF NOT EXISTS idx_threads_visible_project
  ON threads(project_id, hidden);

${NATIVE_GROUP_SESSION_SCHEMA}

CREATE INDEX IF NOT EXISTS idx_connector_native_sessions_thread
  ON connector_native_sessions(thread_id);
CREATE INDEX IF NOT EXISTS idx_connector_native_sessions_chat
  ON connector_native_sessions(provider, external_chat_id);

-- 3. Per-bot dedup table for unbound native groups (never collides across bots)
CREATE TABLE IF NOT EXISTS connector_native_bot_dedup (
  provider            TEXT NOT NULL,
  bot_id              TEXT NOT NULL,
  external_message_id TEXT NOT NULL,
  received_at         INTEGER NOT NULL,
  PRIMARY KEY (provider, bot_id, external_message_id)
);

CREATE INDEX IF NOT EXISTS idx_connector_native_bot_dedup_time
  ON connector_native_bot_dedup(received_at);

-- 4. Native group canTalk grants (per-user 24h or per-group, always revocable)
CREATE TABLE IF NOT EXISTS connector_native_group_grants (
  id                   TEXT PRIMARY KEY,
  provider             TEXT NOT NULL,
  external_chat_id     TEXT NOT NULL,
  chat_name            TEXT NOT NULL DEFAULT '',
  scope                TEXT NOT NULL CHECK (scope IN ('user_24h', 'group')),
  subject_id           TEXT,
  subject_id_type      TEXT,
  subject_display_name TEXT,
  granted_at           INTEGER NOT NULL,
  expires_at           INTEGER,
  revoked_at           INTEGER
);

CREATE INDEX IF NOT EXISTS idx_connector_native_grants_lookup
  ON connector_native_group_grants(provider, external_chat_id, revoked_at);

-- 5. Buffered non-owner access requests (10-min TTL, max 1 pending per chat+sender)
CREATE TABLE IF NOT EXISTS connector_native_access_requests (
  id                  TEXT PRIMARY KEY,
  provider            TEXT NOT NULL,
  bot_id              TEXT NOT NULL REFERENCES connector_bots(id) ON DELETE CASCADE,
  agent_id            TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  external_chat_id    TEXT NOT NULL,
  chat_name           TEXT NOT NULL DEFAULT '',
  external_thread_key TEXT NOT NULL,
  sender_id           TEXT NOT NULL,
  sender_id_type      TEXT NOT NULL,
  sender_display_name TEXT NOT NULL,
  message_json        TEXT NOT NULL,
  message_preview     TEXT NOT NULL,
  status              TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
  created_at          INTEGER NOT NULL,
  expires_at          INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_connector_native_req_pending
  ON connector_native_access_requests(provider, external_chat_id, sender_id_type, sender_id)
  WHERE status = 'pending';

CREATE TRIGGER IF NOT EXISTS cleanup_connector_native_thread
AFTER DELETE ON connector_native_sessions
BEGIN
  DELETE FROM threads WHERE id = OLD.thread_id AND hidden = 1;
END;
`

function upgradePreviewSessions(db: DatabaseSync): void {
  const hasHandles = db
    .prepare("SELECT 1 FROM sqlite_master WHERE name = 'connector_native_collaborator_handles'")
    .get()
  db.exec(`
    DROP TRIGGER IF EXISTS cleanup_connector_native_thread;
    ALTER TABLE connector_native_sessions RENAME TO connector_native_preview_sessions;
    ${NATIVE_GROUP_SESSION_SCHEMA}

    INSERT INTO connector_native_sessions (
      id, provider, bot_id, agent_id, project_id, external_chat_id, external_thread_key,
      trust_tier, chat_mode, chat_name, thread_id, last_active_at, created_at, updated_at
    )
    SELECT p.id, p.provider, p.bot_id, p.agent_id, p.project_id, p.external_chat_id,
      p.external_thread_key,
      CASE WHEN ${
        hasHandles
          ? `EXISTS (
        SELECT 1 FROM connector_native_collaborator_handles h WHERE h.thread_id = p.thread_id
      ) OR`
          : ''
      } EXISTS (
        SELECT 1 FROM messages m WHERE m.thread_id = p.thread_id
          AND json_extract(m.origin_json, '$.senderTrustTier') = 'collaborator'
      ) THEN 'collaborator' ELSE 'owner' END,
      p.chat_mode, p.chat_name, p.thread_id, p.last_active_at, p.created_at, p.updated_at
    FROM connector_native_preview_sessions p;

    DELETE FROM thread_agent_sessions
      WHERE thread_id IN (SELECT thread_id FROM connector_native_sessions WHERE trust_tier = 'collaborator');
    DELETE FROM session_history_anchors
      WHERE thread_id IN (SELECT thread_id FROM connector_native_sessions WHERE trust_tier = 'collaborator');
  `)
  if (hasHandles) {
    db.exec(`
      INSERT INTO thread_agent_sessions (thread_id, agent_id, transport, engine, native_session_id, updated_at)
        SELECT thread_id, agent_id, transport, engine, native_session_id, updated_at
        FROM connector_native_collaborator_handles;
      DROP TABLE connector_native_collaborator_handles;
    `)
  }
  db.exec('DROP TABLE connector_native_preview_sessions')
}

export function migrateConnectorNativeGroups(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(VERSION)) return
    const table = db
      .prepare("SELECT 1 FROM sqlite_master WHERE name = 'connector_native_sessions'")
      .get()
    if (
      table &&
      !db
        .prepare(
          "SELECT 1 FROM pragma_table_info('connector_native_sessions') WHERE name = 'trust_tier'"
        )
        .get()
    ) {
      upgradePreviewSessions(db)
    }
    if (!db.prepare("SELECT 1 FROM pragma_table_info('threads') WHERE name = 'hidden'").get()) {
      db.exec('ALTER TABLE threads ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0')
    }
    db.exec(NATIVE_GROUP_SCHEMA)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      VERSION,
      Date.now()
    )
  })
}
