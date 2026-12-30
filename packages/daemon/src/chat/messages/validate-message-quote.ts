import type { DatabaseSync } from 'node:sqlite'
import { WOO_THREAD_ID, MessageQuoteSchema, type MessageQuote } from '@cowoo/shared'

export function validateMessageQuote(db: DatabaseSync, threadId: string, quote: MessageQuote) {
  if (quote.source === 'discussion' || quote.discussion) {
    if (
      threadId === WOO_THREAD_ID ||
      !MessageQuoteSchema.safeParse(quote).success ||
      !quote.discussion
    )
      throw new Error('Invalid discussion quote.')
    const [part] = quote.parts
    const row = db
      .prepare(`SELECT d.topic,d.status,m.content,m.created_at,m.from_agent_id,m.to_agent_id,
      a.name AS sender,b.name AS recipient FROM discussion_messages m
      JOIN thread_discussions d ON d.id=m.discussion_id AND d.thread_id=m.thread_id
      JOIN threads t ON t.id=d.thread_id
      LEFT JOIN agents a ON a.id=m.from_agent_id LEFT JOIN agents b ON b.id=m.to_agent_id
      WHERE t.id=? AND t.direct_agent_id IS NULL AND t.hidden=0 AND d.id=? AND m.id=?
      AND d.status IN ('open','paused_guard','closed')`)
      .get(threadId, quote.discussion.discussionId, quote.sourceMessageId)
    // DOM selections can omit Markdown delimiters and link destinations.
    if (
      !row ||
      !part ||
      (quote.scope === 'message'
        ? row.content !== part.text
        : !part.text.trim() || part.text.length > Math.max(String(row.content).length + 128, 16384))
    )
      throw new Error('Invalid discussion quote source.')
    return {
      ...quote,
      discussion: {
        discussionId: quote.discussion.discussionId,
        topic: String(row.topic),
        fromAgentId: String(row.from_agent_id),
        toAgentId: String(row.to_agent_id),
        fromAgentName: String(row.sender ?? row.from_agent_id),
        toAgentName: String(row.recipient ?? row.to_agent_id),
        createdAt: Number(row.created_at),
        archived: row.status === 'closed'
      }
    }
  }
  const lookup = db.prepare(`SELECT id, sender_type, turn_id, content FROM messages
    WHERE id = ? AND thread_id = ? AND sender_type IN ('agent', 'user') AND status = 'done' AND turn_anchor = 0`)
  const seen = new Set<string>()
  let turnId: string | undefined
  for (const part of quote.parts) {
    const source = lookup.get(part.messageId, threadId)
    const turn = source?.turn_id ?? part.messageId
    if (
      !source ||
      seen.has(part.messageId) ||
      (turnId && turn !== turnId) ||
      (source.sender_type === 'user' && (quote.parts.length !== 1 || quote.scope === 'turn')) ||
      (quote.scope === 'message' && quote.parts.length !== 1) ||
      (quote.scope !== 'selection' && source.content !== part.text)
    ) {
      throw new Error('Invalid message quote source.')
    }
    seen.add(part.messageId)
    turnId = String(turn)
  }
  if (!seen.has(quote.sourceMessageId)) {
    throw new Error('Missing message quote source.')
  }
  return quote
}
