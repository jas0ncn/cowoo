import type { DaemonRuntimeInfo, Message, ThreadMessagesPage } from '@cowoo/shared'
import { conversationApiPath, daemonFetch } from '../lib/daemon-client'

const MAX_CACHED_THREADS = 5

export interface ThreadMessageHistory {
  readonly recentThreadIds: readonly string[]
  readonly messagesByThread: Record<string, Message[]>
  readonly streamingByThread: Record<string, Message[]>
  readonly loadingByThread: Record<string, boolean>
}

export function retainThreadHistory(state: ThreadMessageHistory, threadId: string) {
  const recent = state.recentThreadIds
  if (recent.at(-1) === threadId) return { changes: state }

  const recentThreadIds = [...recent.filter((id) => id !== threadId), threadId]
  if (recentThreadIds.length <= MAX_CACHED_THREADS) return { changes: { recentThreadIds } }

  const evicted = recentThreadIds.shift()!
  const { [evicted]: messages, ...messagesByThread } = state.messagesByThread
  const { [evicted]: _loading, ...loadingByThread } = state.loadingByThread

  const streamingByThread = { ...state.streamingByThread }
  const streaming = messages?.filter((message) => message.status === 'streaming')
  if (streaming?.length) streamingByThread[evicted] = streaming

  return {
    evicted,
    changes: { recentThreadIds, messagesByThread, streamingByThread, loadingByThread }
  }
}

export async function loadThreadMessagePages(
  daemon: DaemonRuntimeInfo,
  threadId: string,
  signal: AbortSignal
): Promise<Message[]> {
  const messages: Message[] = []
  let cursor: string | null | undefined
  do {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
    const page: ThreadMessagesPage = await daemonFetch<ThreadMessagesPage>(
      daemon,
      `${conversationApiPath(threadId)}/messages${query}`,
      { signal }
    )
    messages.push(...page.messages)
    cursor = page.nextCursor
  } while (cursor)
  return messages
}
