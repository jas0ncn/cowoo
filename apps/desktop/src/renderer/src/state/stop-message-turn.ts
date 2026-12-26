import type { DaemonRuntimeInfo } from '@cowoo/shared'
import { conversationApiPath, daemonFetch } from '../lib/daemon-client'
import { refreshThreadHistory } from './thread-history-cache'
import { useThreadMessagesStore } from './thread-messages-store'

export async function stopMessageTurn(
  daemon: DaemonRuntimeInfo,
  threadId: string,
  messageId: string
): Promise<boolean> {
  const { aborted } = await daemonFetch<{ aborted: boolean }>(
    daemon,
    `${conversationApiPath(threadId)}/messages/${messageId}/abort`,
    { method: 'POST' }
  )
  // An accepted abort can still be finalizing. A missed update needs a fresh snapshot either way.
  await refreshThreadHistory(daemon, threadId)
  const messages = useThreadMessagesStore.getState().messagesByThread[threadId]
  return (
    aborted ||
    !messages?.some((message) => message.id === messageId && message.status === 'streaming')
  )
}
