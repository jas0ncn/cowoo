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

it('binds peer snapshots to a visible task and canonicalizes both endpoints', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`CREATE TABLE threads(id TEXT,hidden INTEGER,direct_agent_id TEXT);
 INSERT INTO threads VALUES('t',0,NULL),('other',0,NULL);
 CREATE TABLE agents(id TEXT,name TEXT);INSERT INTO agents VALUES('a','Alice'),('b','Bob');
 CREATE TABLE thread_discussions(id TEXT,thread_id TEXT,topic TEXT,status TEXT);INSERT INTO thread_discussions VALUES('d','t','Review','closed');
 CREATE TABLE discussion_messages(id TEXT,thread_id TEXT,discussion_id TEXT,content TEXT,created_at INTEGER,from_agent_id TEXT,to_agent_id TEXT); INSERT INTO discussion_messages VALUES('m','t','d','hello',45,'a','b');`)
    const q = {
      source: 'discussion' as const,
      scope: 'message' as const,
      sourceMessageId: 'm',
      parts: [{ messageId: 'm', text: 'hello' }],
      discussion: {
        discussionId: 'd',
        topic: 'Fake',
        fromAgentId: 'x',
        toAgentId: 'y',
        fromAgentName: 'Fake',
        toAgentName: 'Fake',
        createdAt: 1
      }
    }
    expect(validateMessageQuote(db, 't', q).discussion).toEqual({
      discussionId: 'd',
      topic: 'Review',
      fromAgentId: 'a',
      fromAgentName: 'Alice',
      toAgentId: 'b',
      toAgentName: 'Bob',
      createdAt: 45,
      archived: true
    })
    expect(() => validateMessageQuote(db, 'other', q)).toThrow()
    expect(() =>
      validateMessageQuote(db, 't', { ...q, parts: [{ messageId: 'm', text: 'fake' }] })
    ).toThrow()
    for (const status of ['open', 'paused_guard']) {
      db.prepare('UPDATE thread_discussions SET status=?').run(status)
      const selection = { ...q, scope: 'selection' as const }
      expect(validateMessageQuote(db, 't', selection).discussion?.archived).toBe(false)
      for (const text of ['  ', 'x'.repeat(16385)])
        expect(() =>
          validateMessageQuote(db, 't', { ...selection, parts: [{ messageId: 'm', text }] })
        ).toThrow()
    }
    db.exec("UPDATE threads SET direct_agent_id='b'")
    expect(() => validateMessageQuote(db, 't', q)).toThrow()
    db.exec('UPDATE threads SET hidden=1,direct_agent_id=NULL')
    expect(() => validateMessageQuote(db, 't', q)).toThrow()
  } finally {
    db.close()
  }
})
