import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { buildAgentPairKey, type Agent, type Message } from '@cowoo/shared'
import { getHandoffById } from './handoff-dispatcher.js'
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
    invocationId?: string
  },
  roster: readonly Pick<Agent, 'id' | 'name'>[]
) {
  const { threadId, turnId, agentId, text, now, invocationId } = input
  const target = resolveFirstMessageRecipient(text, roster)
  if (input.direct && target) throw new Error('Direct chats cannot wake other agents.')
  if (target?.id === agentId) throw new Error('An agent cannot wake itself.')

  const anchor = db.prepare('SELECT turn_model FROM messages WHERE id = ?').get(turnId)
  const message: Message = {
    id: randomUUID(),
    threadId,
    senderType: 'agent',
    senderAgentId: agentId,
    targetAgentId: null,
    turnId,
    turnPending: true,
    ...(typeof anchor?.turn_model === 'string' && { turnModel: anchor.turn_model }),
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

  const deliveryId = randomUUID()
  db.prepare(`INSERT INTO handoff_events
    (id, thread_id, source_message_id, from_agent_id, to_agent_id, pair_key, title, content, refs_json, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', 'queued', ?)`).run(
    deliveryId,
    threadId,
    message.id,
    agentId,
    target.id,
    buildAgentPairKey(agentId, target.id),
    `@${target.name}`,
    text,
    now
  )
  return { message, delivery: getHandoffById(db, deliveryId) }
}
