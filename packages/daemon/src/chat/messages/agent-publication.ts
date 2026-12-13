import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { type Agent, type Message } from '@cowoo/shared'
import { enqueuePublicationHandoff } from '../../coordinator/handoffs/handoff-dispatcher.js'
import { insertMessageRow } from './thread-message-store.js'
import { resolveFirstMessageRecipient } from './agent-message-recipients.js'

export function insertAgentPublication(
  db: DatabaseSync,
  input: {
    threadId: string
    turnId: string
    agentId: string
    text: string
    now: number
    direct?: boolean
    standalone?: boolean
    replyToMessageId?: string
    invocationId?: string
  },
  roster: readonly Pick<Agent, 'id' | 'name'>[]
) {
  const { threadId, turnId, agentId, text, now, invocationId } = input
  const target = resolveFirstMessageRecipient(text, roster)
  if (input.direct && target) throw new Error('Direct chats cannot wake other agents.')
  if (target?.id === agentId) throw new Error('An agent cannot wake itself.')

  const replyToMessageId = input.replyToMessageId
  if (
    replyToMessageId &&
    !db
      .prepare(`SELECT 1 FROM messages WHERE thread_id = ? AND id = ?
    AND turn_anchor = 0 AND status = 'done' AND (sender_type = 'user' OR
    (sender_type = 'agent' AND trim(content) <> ''))`)
      .get(threadId, replyToMessageId)
  ) {
    throw new Error('Invalid reply target in this thread.')
  }
  const anchor = db.prepare('SELECT turn_model FROM messages WHERE id = ?').get(turnId)
  const message: Message = {
    id: randomUUID(),
    threadId,
    senderType: 'agent',
    senderAgentId: agentId,
    targetAgentId: null,
    ...(input.standalone ? {} : { turnId, turnPending: true }),
    ...(typeof anchor?.turn_model === 'string' && { turnModel: anchor.turn_model }),
    ...(replyToMessageId && { replyToMessageId }),
    content: text,
    steps: [],
    status: 'done',
    usage: null,
    createdAt: now,
    completedAt: now
  }
  insertMessageRow(db, message)
  if (invocationId) {
    db.prepare('UPDATE messages SET publication_call_id = ? WHERE id = ?').run(
      invocationId,
      message.id
    )
  }

  if (!target) return { message, delivery: null }

  const delivery = enqueuePublicationHandoff(db, threadId, message.id, agentId, target, text, now)
  return { message, delivery }
}
