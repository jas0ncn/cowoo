import type { Message, MessageQuote } from '@cowoo/shared'
import { create } from 'zustand'
import { useComposerDiffRefsStore } from './composer-diff-refs'

export const useComposerQuotes = create<{ drafts: Record<string, MessageQuote | undefined> }>(
  () => ({ drafts: {} })
)

export function setComposerQuote(key: string, quote?: MessageQuote) {
  useComposerQuotes.setState(({ drafts }) => ({ drafts: { ...drafts, [key]: quote } }))
  if (quote) {
    useComposerDiffRefsStore.getState().requestComposerFocus(key)
  }
}

export function quoteMessage(messages: readonly Message[], source: Message): MessageQuote {
  if (source.senderType === 'user') {
    return {
      scope: 'message',
      sourceMessageId: source.id,
      parts: [{ messageId: source.id, text: source.content }]
    }
  }
  const parts = messages
    .filter(
      (item) =>
        item.senderType === 'agent' &&
        !item.turnAnchor &&
        item.status === 'done' &&
        item.content &&
        (source.turnId ? item.turnId === source.turnId : item.id === source.id)
    )
    .map(({ id, content }) => ({ messageId: id, text: content }))
  return { scope: 'turn', sourceMessageId: source.id, parts }
}
