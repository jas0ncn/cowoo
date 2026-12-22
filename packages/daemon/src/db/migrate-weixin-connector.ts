import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

const WEIXIN_CONNECTOR_SCHEMA_V52_SQL = `
CREATE TABLE IF NOT EXISTS weixin_connector_account (
  id                       TEXT PRIMARY KEY,
  enabled                  INTEGER NOT NULL DEFAULT 1,
  ilink_bot_id             TEXT NOT NULL,
  owner_user_id            TEXT NOT NULL,
  base_url                 TEXT NOT NULL,
  cdn_base_url             TEXT NOT NULL DEFAULT 'https://novac2c.cdn.weixin.qq.com/c2c',
  token_ciphertext         TEXT NOT NULL,
  token_hint               TEXT NOT NULL DEFAULT '',
  recent_tokens_ciphertext TEXT NOT NULL DEFAULT '',
  get_updates_buf          TEXT NOT NULL DEFAULT '',
  status                   TEXT NOT NULL DEFAULT 'disconnected',
  paused_until             INTEGER,
  last_error               TEXT,
  default_project_id       TEXT REFERENCES projects(id) ON DELETE SET NULL,
  default_agent_id         TEXT REFERENCES agents(id) ON DELETE SET NULL,
  created_at               INTEGER NOT NULL,
  updated_at               INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS weixin_connector_sessions (
  bot_id                     TEXT NOT NULL,
  user_id                    TEXT NOT NULL,
  active_project_id          TEXT REFERENCES projects(id) ON DELETE SET NULL,
  active_thread_id           TEXT REFERENCES threads(id) ON DELETE SET NULL,
  active_agent_id            TEXT REFERENCES agents(id) ON DELETE SET NULL,
  context_token              TEXT,
  context_token_updated_at   INTEGER,
  consecutive_outbound_count INTEGER NOT NULL DEFAULT 0,
  context_window_expired     INTEGER NOT NULL DEFAULT 0,
  typing_ticket              TEXT,
  typing_ticket_updated_at   INTEGER,
  updated_at                 INTEGER NOT NULL,
  PRIMARY KEY (bot_id, user_id)
);
`

export function migrateWeixinConnector(db: DatabaseSync): void {
  withTransaction(db, () => {
    // Woo previews also recorded v52, so the marker alone cannot prove these tables exist.
    db.exec(WEIXIN_CONNECTOR_SCHEMA_V52_SQL)
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (52, ?)').run(
      Date.now()
    )
  })
}
