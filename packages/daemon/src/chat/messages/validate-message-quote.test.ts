import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import type { MessageQuote } from '@cowoo/shared'
import { validateMessageQuote } from './validate-message-quote.js'
import { ThreadTurnQueue } from '../../coordinator/turns/thread-turn-queue.js'

it('keeps the selected turn snapshot through queuing and rejects unrelated sources', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`CREATE TABLE messages (id TEXT, thread_id TEXT, sender_type TEXT, status TEXT, turn_anchor INTEGER, turn_id TEXT, content TEXT);
      INSERT INTO messages VALUES ('a1','thread','agent','done',0,'a','First'),('b1','thread','agent','done',0,'b','Other'),('a2','thread','agent','done',0,'a','Second'),('a3','thread','agent','done',0,'a','Later');`)
    const quote: MessageQuote = {
      scope: 'turn',
      sourceMessageId: 'a2',
      parts: [
        { messageId: 'a1', text: 'First' },
        { messageId: 'a2', text: 'Second' }
      ]
    }
    const queue = new ThreadTurnQueue()
    queue.enqueue({
      threadId: 'thread',
      targetAgentId: 'agent',
      content: 'Explain',
      quote: validateMessageQuote(db, 'thread', quote)
    })
    expect(queue.takeNextForAgent('thread', 'agent')?.quote).toEqual(quote)
    expect(() => validateMessageQuote(db, 'another-thread', quote)).toThrow()
    expect(() =>
      validateMessageQuote(db, 'thread', {
        ...quote,
        parts: [...quote.parts, { messageId: 'b1', text: 'Other' }]
      })
    ).toThrow()
  } finally {
    db.close()
  }
})
