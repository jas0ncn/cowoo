import {
  THREAD_PREVIEW_LENGTH,
  displayStructuredAgentMentions,
  type Message,
  type Thread,
  type ThreadActivity
} from '@cowoo/shared'
import { create } from 'zustand'

export const useThreadActivityStore = create<Record<string, ThreadActivity>>(() => ({}))

function mergeActivity(
  current: ThreadActivity | undefined,
  incoming: ThreadActivity
): ThreadActivity {
  if (!current) return incoming

  const prior = current.latestTextMessage
  const next = incoming.latestTextMessage
  const isNewer =
    next &&
    (!prior ||
      next.createdAt > prior.createdAt ||
      (next.createdAt === prior.createdAt && next.id > prior.id))
  const newAgentIds = incoming.participantAgentIds.filter(
    (id) => !current.participantAgentIds.includes(id)
  )
  if (!isNewer && newAgentIds.length === 0) return current

  return {
    latestTextMessage: isNewer ? next : prior,
    participantAgentIds: [...current.participantAgentIds, ...newAgentIds]
  }
}

export function seedThreadActivity(threads: readonly Thread[]): void {
  useThreadActivityStore.setState((state) => {
    let updated = state
    for (const { id, activity } of threads) {
      if (!activity) continue
      const next = mergeActivity(state[id], activity)
      if (next === state[id]) continue
      if (updated === state) updated = { ...state }
      updated[id] = next
    }
    return updated
  }, true)
}

export function recordThreadMessageActivity(message: Message): void {
  if (message.senderType === 'system') return
  const agentId = message.senderType === 'agent' ? message.senderAgentId : message.targetAgentId
  const text =
    message.status === 'done' || message.status === 'aborted'
      ? displayStructuredAgentMentions(message.content).trim().slice(0, THREAD_PREVIEW_LENGTH)
      : ''
  if (!agentId && !text) return

  useThreadActivityStore.setState((state) => {
    const current = state[message.threadId]
    const next = mergeActivity(current, {
      latestTextMessage: text ? { id: message.id, createdAt: message.createdAt, text } : undefined,
      participantAgentIds: agentId ? [agentId] : []
    })
    return next === current ? state : { [message.threadId]: next }
  })
}

export function removeThreadActivity(threadId: string): void {
  useThreadActivityStore.setState((state) => {
    if (!state[threadId]) return state
    const next = { ...state }
    delete next[threadId]
    return next
  }, true)
}
