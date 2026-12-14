import type { DatabaseSync } from 'node:sqlite'
import { CHIEF_AGENT_ID, type HandoffEvent } from '@cowoo/shared'

export function buildHandoffPrompt(fromAgentName: string, handoff: HandoffEvent): string {
  const sender = handoff.fromAgentId === CHIEF_AGENT_ID ? 'Chief' : fromAgentName
  const sections = [`[Task from "${sender}"]`, `Task: ${handoff.title}`, '', handoff.content]
  if (handoff.refs.length > 0) {
    sections.push('', 'Referenced paths / notes:', ...handoff.refs.map((ref) => `- ${ref}`))
  }
  return sections.join('\n')
}

export function buildHandoffDeliveryPrompt(
  db: DatabaseSync,
  name: string,
  handoff: HandoffEvent
): string {
  const source = db
    .prepare('SELECT turn_id FROM messages WHERE id = ?')
    .get(handoff.sourceMessageId) as { turn_id: string | null } | undefined
  if (!source?.turn_id) return buildHandoffPrompt(name, handoff)
  return `Message from ${name} (message ID: ${handoff.sourceMessageId}):\n\n${handoff.content}`
}

export function buildHandoffSteerPrompt(fromAgentName: string, handoff: HandoffEvent): string {
  const detail =
    handoff.refs.length > 0
      ? `${handoff.content}\n\nReferenced paths / notes:\n${handoff.refs.map((ref) => `- ${ref}`).join('\n')}`
      : handoff.content
  return `Incoming teammate message from ${fromAgentName} (message ID: ${handoff.sourceMessageId}). Apply corrections and additional context to the relevant task without a separate acknowledgment. Answer independent requests or progress questions separately with send_message using this reply_to ID. Continue any outstanding work unless the new request replaces it.\n\n${detail}`
}
