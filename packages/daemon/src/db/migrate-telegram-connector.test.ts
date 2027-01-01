import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { migrateTelegramConnector } from './migrate-telegram-connector.js'

it('keeps v69 delivery receipts and retries while pinning only active Telegram discussions', () => {
  using db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_migrations VALUES (66, 1000), (67, 1000), (68, 1000), (69, 1000);
    CREATE TABLE threads (id TEXT PRIMARY KEY);
    INSERT INTO threads VALUES ('thread');
    CREATE TABLE messages (
      id TEXT PRIMARY KEY, thread_id TEXT, sender_type TEXT, turn_id TEXT,
      turn_anchor INTEGER, reply_to_message_id TEXT, origin_json TEXT
    );
    INSERT INTO messages VALUES
      ('telegram-user', 'thread', 'user', NULL, 0, NULL, '{"provider":"telegram"}'),
      ('turn', 'thread', 'agent', NULL, 1, 'telegram-user', NULL),
      ('handoff', 'thread', 'agent', 'turn', 0, NULL, NULL),
      ('desktop-user', 'thread', 'user', NULL, 0, 'telegram-user', NULL);
    CREATE TABLE thread_discussions (
      id TEXT PRIMARY KEY, thread_id TEXT, status TEXT, anchor_message_id TEXT
    );
    INSERT INTO thread_discussions VALUES
      ('open-telegram', 'thread', 'open', 'handoff'),
      ('closed-telegram', 'thread', 'closed', 'telegram-user'),
      ('open-desktop', 'thread', 'open', 'desktop-user');
    CREATE TABLE telegram_requests (id TEXT PRIMARY KEY, thread_id TEXT);
    INSERT INTO telegram_requests VALUES ('telegram-user', 'thread'), ('retry-request', 'thread');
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
    INSERT INTO telegram_deliveries VALUES
      ('sent-anchor', 'telegram-user', 'thread', 'sent', NULL,
        '{"responseMessageId":"sent-publication","sentParts":1,"externalMessageIds":["123"]}', '[]', 2, 3),
      ('retry-anchor', 'retry-request', 'thread', 'rate_limited', 4000,
        '{"responseMessageId":"retry-publication","sentParts":1,"externalMessageIds":["456"]}', '["part one","part two"]', 2, 3);
  `)
  const oldColumns = `SELECT id, request_id, thread_id, status, retry_at, details_json,
    chunks_json, bot_generation, group_bot_generation FROM telegram_deliveries ORDER BY rowid`
  const before = db.prepare(oldColumns).all()

  migrateTelegramConnector(db)
  migrateTelegramConnector(db)

  expect(db.prepare(oldColumns).all()).toEqual(before)
  expect(
    db.prepare('SELECT response_message_id FROM telegram_deliveries ORDER BY rowid').all()
  ).toEqual([
    { response_message_id: 'sent-publication' },
    { response_message_id: 'retry-publication' }
  ])
  expect(db.prepare('SELECT * FROM telegram_discussion_requests').all()).toEqual([
    { discussion_id: 'open-telegram', request_id: 'telegram-user' }
  ])
  expect(db.prepare('SELECT * FROM telegram_completion_candidates').all()).toEqual([])

  const insert = db.prepare(`INSERT INTO telegram_deliveries
    (id, request_id, response_message_id, thread_id, status, details_json, chunks_json)
    VALUES (?, 'telegram-user', ?, 'thread', 'pending', '{}', '[]')`)
  expect(() => insert.run('duplicate-id', 'sent-publication')).toThrow('UNIQUE constraint failed')
  expect(insert.run('completion', 'completion-publication').changes).toBe(1)
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})
