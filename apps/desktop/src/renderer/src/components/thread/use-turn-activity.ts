import type { Message } from '@cowoo/shared'
import { useThreadInteractionsStore } from '@/state/thread-interactions-store'

export function useTurnActivity(message: Message) {
  const active = message.senderType === 'agent' && message.status === 'streaming'
  const waiting = useThreadInteractionsStore(
    (s) =>
      active &&
      s.interactionsByThread[message.threadId]?.some((item) => item.messageId === message.id)
  )
  if (!active) return 'idle'
  if (waiting) return 'waiting'
  return message.steps.some((step) => step.kind === 'tool' && step.status === 'running')
    ? 'working'
    : 'thinking'
}
