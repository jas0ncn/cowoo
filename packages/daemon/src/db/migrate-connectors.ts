import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

const CONNECTORS_SCHEMA_V35_SQL = `
CREATE TABLE IF NOT EXISTS connector_providers (
  provider       TEXT PRIMARY KEY,
  enabled        INTEGER NOT NULL DEFAULT 1,
  allowlist_json TEXT NOT NULL DEFAULT '[]',
  settings_json  TEXT NOT NULL DEFAULT '{}',
  updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS connector_bots (
  id                           TEXT PRIMARY KEY,
  provider                     TEXT NOT NULL,
  scope                        TEXT NOT NULL CHECK (scope IN ('global', 'agent')),
  agent_id                     TEXT REFERENCES agents(id) ON DELETE CASCADE,
  default_project_id           TEXT REFERENCES projects(id) ON DELETE SET NULL,
  external_app_id              TEXT NOT NULL,
  bot_name                     TEXT NOT NULL DEFAULT '',
  bot_open_id                  TEXT,
  domain                       TEXT NOT NULL DEFAULT 'feishu',
  secret_ciphertext            TEXT NOT NULL,
  secret_hint                  TEXT NOT NULL DEFAULT '',
  status                       TEXT NOT NULL DEFAULT 'disconnected',
  enabled                      INTEGER NOT NULL DEFAULT 1,
  last_error                   TEXT,
  missing_scopes_json          TEXT NOT NULL DEFAULT '[]',
  optional_missing_scopes_json TEXT NOT NULL DEFAULT '[]',
  created_at                   INTEGER NOT NULL,
  updated_at                   INTEGER NOT NULL,
  UNIQUE (provider, external_app_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_connector_bots_global
  ON connector_bots(provider) WHERE scope = 'global';

CREATE UNIQUE INDEX IF NOT EXISTS idx_connector_bots_agent
  ON connector_bots(provider, agent_id) WHERE scope = 'agent' AND agent_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS connector_channel_bindings (
  id                TEXT PRIMARY KEY,
  provider          TEXT NOT NULL,
  scope             TEXT NOT NULL CHECK (scope IN ('project', 'thread')),
  project_id        TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  thread_id         TEXT REFERENCES threads(id) ON DELETE CASCADE,
  external_chat_id  TEXT NOT NULL,
  chat_mode         TEXT NOT NULL CHECK (chat_mode IN ('thread', 'chat')),
  group_name        TEXT NOT NULL,
  creating_bot_id   TEXT NOT NULL REFERENCES connector_bots(id),
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  pause_notified_at INTEGER,
  warning_json      TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  UNIQUE (provider, external_chat_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_connector_bindings_project
  ON connector_channel_bindings(provider, project_id) WHERE scope = 'project';

CREATE UNIQUE INDEX IF NOT EXISTS idx_connector_bindings_thread
  ON connector_channel_bindings(provider, thread_id) WHERE scope = 'thread' AND thread_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS connector_thread_links (
  provider                TEXT NOT NULL,
  external_chat_id        TEXT NOT NULL,
  external_thread_key     TEXT NOT NULL,
  thread_id               TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  root_message_id         TEXT NOT NULL,
  last_addressed_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  created_at              INTEGER NOT NULL,
  updated_at              INTEGER NOT NULL,
  PRIMARY KEY (provider, external_chat_id, external_thread_key)
);

CREATE INDEX IF NOT EXISTS idx_connector_thread_links_thread
  ON connector_thread_links(thread_id);

CREATE TABLE IF NOT EXISTS connector_inbound_dedup (
  provider            TEXT NOT NULL,
  external_message_id TEXT NOT NULL,
  received_at         INTEGER NOT NULL,
  PRIMARY KEY (provider, external_message_id)
);

CREATE INDEX IF NOT EXISTS idx_connector_inbound_dedup_time
  ON connector_inbound_dedup(received_at);

CREATE TABLE IF NOT EXISTS connector_outbound_messages (
  provider            TEXT NOT NULL,
  external_message_id TEXT NOT NULL,
  cowoo_message_id    TEXT,
  thread_id           TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  bot_id              TEXT NOT NULL,
  created_at          INTEGER NOT NULL,
  PRIMARY KEY (provider, external_message_id)
);

CREATE INDEX IF NOT EXISTS idx_connector_outbound_cowoo_msg
  ON connector_outbound_messages(cowoo_message_id);
`

export function migrateConnectors(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 35').get()) return
    db.exec(CONNECTORS_SCHEMA_V35_SQL)
    const hasOriginColumn = db
      .prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name = 'origin_json'")
      .get()
    if (!hasOriginColumn) {
      db.exec('ALTER TABLE messages ADD COLUMN origin_json TEXT')
    }
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (35, ?)').run(
      Date.now()
    )
  })
}
