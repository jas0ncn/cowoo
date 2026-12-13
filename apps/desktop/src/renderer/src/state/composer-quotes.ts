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

export function quoteMessage(source: Message): MessageQuote {
  return {
    scope: 'message',
    sourceMessageId: source.id,
    parts: [{ messageId: source.id, text: source.content }]
  }
}
