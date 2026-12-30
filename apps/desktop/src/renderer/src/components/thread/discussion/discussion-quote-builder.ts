import type {
  Agent,
  DaemonRuntimeInfo,
  DiscussionMessage,
  MessageQuote,
  ThreadDiscussion
} from '@cowoo/shared'
import { useThreadDiscussionsStore } from '@/state/thread-discussions-store'
import { openDiscussion } from './discussion-controls'

export function buildDiscussionQuote(
  d: ThreadDiscussion,
  m: DiscussionMessage,
  agents: readonly Agent[],
  selection?: string
): MessageQuote {
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? id
  return {
    source: 'discussion',
    scope: selection === undefined ? 'message' : 'selection',
    sourceMessageId: m.id,
    parts: [{ messageId: m.id, text: selection ?? m.content }],
    discussion: {
      discussionId: d.id,
      topic: d.topic,
      fromAgentId: m.fromAgentId,
      fromAgentName: name(m.fromAgentId),
      toAgentId: m.toAgentId,
      toAgentName: name(m.toAgentId),
      createdAt: m.createdAt,
      archived: d.status === 'closed'
    }
  }
}

export async function jumpToDiscussionQuote(
  daemon: DaemonRuntimeInfo,
  projectId: string,
  threadId: string,
  quote: MessageQuote
) {
  const get = useThreadDiscussionsStore.getState
  const id = quote.discussion?.discussionId
  if (!id) return false
  if (!get().discussionsByThread[threadId]) await get().loadDiscussions(daemon, threadId)
  const d = get().discussionsByThread[threadId]?.find((item) => item.id === id)
  if (!d) return false
  // Resolve the target before changing tabs so missing sources leave the snapshot in place.
  const visited = new Set<string | undefined>()
  while (!get().peekMessagesByDiscussion[id]?.some((m) => m.id === quote.sourceMessageId)) {
    const state = get()
    if (state.peekLoadingByDiscussion[id] || state.peekLoadingMoreByDiscussion[id]) {
      await new Promise<void>((resolve) => {
        const stop = useThreadDiscussionsStore.subscribe((s) => {
          if (!s.peekLoadingByDiscussion[id] && !s.peekLoadingMoreByDiscussion[id]) {
            stop()
            resolve()
          }
        })
      })
      continue
    }
    const before = state.peekNextBeforeByDiscussion[id]
    if (visited.has(before) || (state.peekMessagesByDiscussion[id] && !before)) return false
    visited.add(before)
    await state.loadPeekMessages(daemon, threadId, id, { before })
  }
  openDiscussion(projectId, d, quote.sourceMessageId)
  return true
}
