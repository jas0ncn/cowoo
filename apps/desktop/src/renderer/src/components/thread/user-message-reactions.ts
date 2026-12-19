import type { Message, MessageReaction } from '@cowoo/shared'
import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { isLiveAgentTurn } from '@/state/thread-message-order'
import { useThreadMessagesStore } from '@/state/thread-messages-store'

const WORKING_EMOJI = '👀'

export function deriveWorkingAgentIdsForMessage(
  messages: readonly Message[] | undefined,
  messageId: string
): string[] {
  if (!messages || messages.length === 0) return []
  const agentIds: string[] = []
  const seen = new Set<string>()
  for (const message of messages) {
    if (!isLiveAgentTurn(message) || !message.senderAgentId) continue
    const matchesTrigger =
      message.replyToMessageId === messageId ||
      Boolean(message.steeredMessageIds?.includes(messageId))
    if (!matchesTrigger || seen.has(message.senderAgentId)) continue
    seen.add(message.senderAgentId)
    agentIds.push(message.senderAgentId)
  }
  return agentIds
}

export function deriveMessageReactions(
  messages: readonly Message[] | undefined,
  messageId: string
): MessageReaction[] {
  return deriveWorkingAgentIdsForMessage(messages, messageId).map((actorId) => ({
    emoji: WORKING_EMOJI,
    actorType: 'agent',
    actorId
  }))
}

export function useUserMessageReactions(
  threadId: string,
  messageId: string
): readonly MessageReaction[] {
  const agentIds = useThreadMessagesStore(
    useShallow((s) => deriveWorkingAgentIdsForMessage(s.messagesByThread[threadId], messageId))
  )
  return useMemo(
    () =>
      agentIds.map((actorId) => ({
        emoji: WORKING_EMOJI,
        actorType: 'agent',
        actorId
      })),
    [agentIds]
  )
}
