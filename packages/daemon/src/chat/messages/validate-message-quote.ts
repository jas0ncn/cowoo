import type { DatabaseSync } from 'node:sqlite'
import type { MessageQuote } from '@cowoo/shared'

export function validateMessageQuote(db: DatabaseSync, threadId: string, quote: MessageQuote) {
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
      (quote.scope === 'message' && source.sender_type !== 'user') ||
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
