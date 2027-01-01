import type { DatabaseSync } from 'node:sqlite'
import { pinTelegramDiscussionRequest } from '../connectors/telegram/telegram-completion-queue.js'
import { withTransaction } from './row-mappers.js'

export function migrateTelegramConnector(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 67').get()) return
    db.exec(`
      CREATE TABLE telegram_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL DEFAULT 0,
        owner_revision INTEGER NOT NULL DEFAULT 0,
        owner_json TEXT
      );
      INSERT INTO telegram_settings (id) VALUES (1);

      CREATE TABLE telegram_bots (
        id TEXT PRIMARY KEY,
        telegram_bot_id TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL CHECK (role IN ('woo', 'agent')),
        agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,
        default_project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        username TEXT NOT NULL,
        display_name TEXT NOT NULL,
        can_join_groups INTEGER NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        private_enabled INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        issue_json TEXT,
        token_ciphertext TEXT NOT NULL,
        generation INTEGER NOT NULL DEFAULT 1,
        offset INTEGER NOT NULL DEFAULT 0,
        cursor_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE UNIQUE INDEX telegram_woo_bot ON telegram_bots(role) WHERE role = 'woo';
      CREATE UNIQUE INDEX telegram_agent_bot ON telegram_bots(agent_id) WHERE role = 'agent';

      CREATE TABLE telegram_updates (
        bot_id TEXT NOT NULL REFERENCES telegram_bots(id) ON DELETE CASCADE,
        update_id INTEGER NOT NULL,
        generation INTEGER NOT NULL,
        payload_json TEXT,
        received_at INTEGER NOT NULL,
        PRIMARY KEY (bot_id, update_id)
      );
      CREATE INDEX telegram_pending_updates ON telegram_updates(bot_id, update_id)
        WHERE payload_json IS NOT NULL;

      CREATE TABLE telegram_pairing (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        code_hash TEXT NOT NULL,
        generation INTEGER NOT NULL,
        details_json TEXT NOT NULL
      );

      CREATE TABLE telegram_bindings (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL UNIQUE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL DEFAULT 1,
        owner_revision INTEGER NOT NULL,
        bound_at INTEGER NOT NULL,
        fallback_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        chat_json TEXT NOT NULL,
        issue_json TEXT
      );

      CREATE TABLE telegram_binding_bots (
        binding_id TEXT NOT NULL REFERENCES telegram_bindings(id) ON DELETE CASCADE,
        bot_id TEXT NOT NULL REFERENCES telegram_bots(id) ON DELETE CASCADE,
        enabled INTEGER NOT NULL,
        membership TEXT NOT NULL,
        generation INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (binding_id, bot_id)
      );

      CREATE TABLE telegram_binding_requests (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL REFERENCES telegram_bots(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        fallback_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        code_hash TEXT NOT NULL UNIQUE,
        bot_generation INTEGER NOT NULL,
        owner_revision INTEGER NOT NULL,
        status TEXT NOT NULL,
        binding_id TEXT,
        issue_json TEXT,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE telegram_topics (
        binding_id TEXT NOT NULL,
        binding_revision INTEGER NOT NULL,
        topic_key TEXT NOT NULL,
        thread_id TEXT UNIQUE REFERENCES threads(id) ON DELETE SET NULL,
        title TEXT,
        closed INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (binding_id, binding_revision, topic_key)
      );

      CREATE TABLE telegram_join_requests (
        id TEXT PRIMARY KEY,
        binding_id TEXT NOT NULL REFERENCES telegram_bindings(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        request_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        requester_json TEXT NOT NULL,
        source_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE telegram_grants (
        binding_id TEXT NOT NULL REFERENCES telegram_bindings(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        person_json TEXT NOT NULL,
        grant_id TEXT NOT NULL,
        granted_at INTEGER NOT NULL,
        PRIMARY KEY (binding_id, user_id)
      );

      CREATE TABLE telegram_requests (
        id TEXT PRIMARY KEY,
        request_key TEXT NOT NULL UNIQUE,
        project_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        thread_id TEXT,
        text TEXT NOT NULL,
        source_json TEXT NOT NULL,
        requester_json TEXT NOT NULL,
        bot_generation INTEGER NOT NULL,
        owner_revision INTEGER NOT NULL,
        group_bot_generation INTEGER,
        grant_id TEXT,
        owner INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        quoted_message_id TEXT,
        state TEXT NOT NULL,
        approval_status TEXT,
        approval_expires_at INTEGER,
        approval_issue_json TEXT,
        response_message_id TEXT UNIQUE
      );
      CREATE INDEX telegram_request_queue ON telegram_requests(state, created_at);

      CREATE TABLE telegram_deliveries (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL UNIQUE REFERENCES telegram_requests(id),
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        retry_at INTEGER,
        details_json TEXT NOT NULL,
        chunks_json TEXT NOT NULL,
        bot_generation INTEGER,
        group_bot_generation INTEGER
      );
      CREATE INDEX telegram_ready_deliveries ON telegram_deliveries(status, retry_at);
      CREATE INDEX telegram_thread_deliveries ON telegram_deliveries(thread_id);
      CREATE TABLE telegram_sent_messages (
        chat_id TEXT NOT NULL,
        sending_bot_id TEXT NOT NULL,
        external_message_id TEXT NOT NULL,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        cowoo_message_id TEXT NOT NULL,
        request_id TEXT NOT NULL REFERENCES telegram_requests(id),
        PRIMARY KEY (chat_id, sending_bot_id, external_message_id)
      );
    `)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (67, ?)').run(Date.now())
  })
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 68').get()) return
    db.exec(`ALTER TABLE telegram_requests ADD COLUMN owner_elevation_pending INTEGER NOT NULL
      DEFAULT 0 CHECK (owner_elevation_pending IN (0, 1))`)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (68, ?)').run(Date.now())
  })
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 69').get()) return
    db.exec(`CREATE TABLE telegram_owner_turn_grants (
      message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL REFERENCES telegram_requests(id) ON DELETE CASCADE,
      handoff_id TEXT UNIQUE REFERENCES handoff_events(id) ON DELETE CASCADE,
      can_delegate INTEGER NOT NULL DEFAULT 1 CHECK (can_delegate IN (0, 1))
    );
    CREATE UNIQUE INDEX telegram_owner_root_grant
      ON telegram_owner_turn_grants(request_id) WHERE handoff_id IS NULL`)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (69, ?)').run(Date.now())
  })
  migrateTelegramCompletionReplies(db)
}

function migrateTelegramCompletionReplies(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 70').get()) return
    db.exec(`
      ALTER TABLE telegram_deliveries RENAME TO telegram_deliveries_v69;
      CREATE TABLE telegram_deliveries (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL REFERENCES telegram_requests(id),
        response_message_id TEXT NOT NULL UNIQUE,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        retry_at INTEGER,
        details_json TEXT NOT NULL,
        chunks_json TEXT NOT NULL,
        bot_generation INTEGER,
        group_bot_generation INTEGER
      );
      INSERT INTO telegram_deliveries (
        id, request_id, response_message_id, thread_id, status, retry_at, details_json,
        chunks_json, bot_generation, group_bot_generation
      ) SELECT id, request_id, COALESCE(json_extract(details_json, '$.responseMessageId'), id),
        thread_id, status, retry_at, details_json, chunks_json, bot_generation, group_bot_generation
        FROM telegram_deliveries_v69 ORDER BY rowid;
      DROP TABLE telegram_deliveries_v69;
      CREATE INDEX telegram_ready_deliveries ON telegram_deliveries(status, retry_at);
      CREATE INDEX telegram_thread_deliveries ON telegram_deliveries(thread_id);

      CREATE TABLE telegram_discussion_requests (
        discussion_id TEXT PRIMARY KEY REFERENCES thread_discussions(id) ON DELETE CASCADE,
        request_id TEXT NOT NULL REFERENCES telegram_requests(id) ON DELETE CASCADE
      );
      CREATE TABLE telegram_completion_candidates (
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        request_id TEXT NOT NULL REFERENCES telegram_requests(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('discussion_summary', 'explicit_reply'))
      );
    `)
    const inProgress = db
      .prepare(`SELECT id, thread_id, anchor_message_id FROM thread_discussions
      WHERE status IN ('open', 'paused_guard') AND anchor_message_id IS NOT NULL`)
      .all() as {
      id: string
      thread_id: string
      anchor_message_id: string
    }[]
    for (const { id, thread_id, anchor_message_id } of inProgress)
      pinTelegramDiscussionRequest(db, id, thread_id, anchor_message_id)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (70, ?)').run(Date.now())
  })
}
