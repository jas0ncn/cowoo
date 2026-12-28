import { DatabaseSync } from 'node:sqlite'
import { ThreadMessageCursorSchema } from '@cowoo/shared'
import { expect, it } from 'vitest'
import {
  createUserMessage,
  insertMessageRow,
  listThreadMessagePage,
  listThreadMessagesFromDb
} from './thread-message-store.js'

it('paginates messages without skipping rows with the same timestamp', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE messages (
        id TEXT PRIMARY KEY, thread_id TEXT, sender_type TEXT, sender_agent_id TEXT,
        target_agent_id TEXT, recipient_agent_ids_json TEXT, content TEXT,
        attachments_json TEXT, diff_refs_json TEXT, screen_context_json TEXT, artifact_selections_json TEXT,
        steps_json TEXT, status TEXT, usage_json TEXT, origin_json TEXT,
        created_at INTEGER, completed_at INTEGER,
        quote_json TEXT, reply_to_message_id TEXT, steer_status TEXT,
        turn_anchor INTEGER, turn_id TEXT, relay_id TEXT, turn_model TEXT, turn_pending INTEGER,
        streaming_owner_id TEXT, streaming_owner_pid INTEGER
      );
      CREATE INDEX idx_messages_thread_time ON messages (thread_id, created_at);
    `)
    const messages = Array.from({ length: 205 }, (_, i) =>
      createUserMessage('thread', 'agent', `Message ${i}`, 123)
    )
    for (const message of messages) insertMessageRow(db, message)
    insertMessageRow(db, createUserMessage('other-thread', 'agent', 'Other thread', 123))

    const first = listThreadMessagePage(db, 'thread')
    const second = listThreadMessagePage(
      db,
      'thread',
      ThreadMessageCursorSchema.parse(first.nextCursor)
    )
    const last = listThreadMessagePage(
      db,
      'thread',
      ThreadMessageCursorSchema.parse(second.nextCursor)
    )

    expect([first.messages.length, second.messages.length, last.messages.length]).toEqual([
      100, 100, 5
    ])
    expect(
      [...first.messages, ...second.messages, ...last.messages].map((message) => message.id)
    ).toEqual(messages.map((message) => message.id))
    expect(last.nextCursor).toBeNull()
  } finally {
    db.close()
  }
})

it('persists and reads back the explicit recipient list', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE messages (
        id TEXT PRIMARY KEY, thread_id TEXT, sender_type TEXT, sender_agent_id TEXT,
        target_agent_id TEXT, recipient_agent_ids_json TEXT, content TEXT,
        attachments_json TEXT, diff_refs_json TEXT, screen_context_json TEXT, artifact_selections_json TEXT,
        steps_json TEXT, status TEXT, usage_json TEXT, origin_json TEXT,
        created_at INTEGER, completed_at INTEGER,
        quote_json TEXT, reply_to_message_id TEXT, steer_status TEXT,
        turn_anchor INTEGER, turn_id TEXT, relay_id TEXT, turn_model TEXT, turn_pending INTEGER,
        streaming_owner_id TEXT, streaming_owner_pid INTEGER
      );
    `)
    const message = createUserMessage(
      'thread',
      'agent-a',
      'hi',
      100,
      [],
      [],
      ['agent-a', 'agent-b']
    )
    message.quote = {
      scope: 'selection',
      sourceMessageId: 'publication',
      parts: [{ messageId: 'publication', text: 'line', offset: 4 }]
    }
    insertMessageRow(db, message)
    const [stored] = listThreadMessagesFromDb(db, 'thread')
    expect(stored?.quote).toEqual(message.quote)
    expect(stored?.recipientAgentIds).toEqual(['agent-a', 'agent-b'])
  } finally {
    db.close()
  }
})
