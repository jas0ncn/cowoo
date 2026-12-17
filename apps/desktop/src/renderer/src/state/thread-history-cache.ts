import type { DaemonRuntimeInfo } from '@cowoo/shared'
import { useThreadMessagesStore } from './thread-messages-store'

let liveDaemon: DaemonRuntimeInfo | null = null
const requests = new WeakMap<DaemonRuntimeInfo, Map<string, Promise<boolean>>>()

export function setHistoryConnection(daemon: DaemonRuntimeInfo, connected: boolean) {
  requests.delete(daemon)
  liveDaemon = connected ? daemon : null

  if (!connected) {
    // An off-screen turn can finish while the renderer misses its final event.
    useThreadMessagesStore.setState({ streamingByThread: {} })
  }
}

export function refreshThreadHistory(daemon: DaemonRuntimeInfo, threadId: string) {
  requests.get(daemon)?.delete(threadId)
  // A late Stop response must not bring back an evicted conversation.
  if (!useThreadMessagesStore.getState().recentThreadIds.includes(threadId))
    return Promise.resolve(false)
  return ensureThreadHistory(daemon, threadId)
}

export function ensureThreadHistory(daemon: DaemonRuntimeInfo, threadId: string) {
  let cache = requests.get(daemon)
  if (!cache) {
    cache = new Map()
    requests.set(daemon, cache)
  }

  const store = useThreadMessagesStore.getState()
  const evicted = store.retainHistory(threadId)
  if (evicted) cache.delete(evicted)

  const pending = cache.get(threadId)
  if (pending) return pending

  const request = store.loadMessages(daemon, threadId).then((loaded) => {
    // Only a complete snapshot followed by uninterrupted events is safe to reuse.
    if ((!loaded || liveDaemon !== daemon) && cache.get(threadId) === request) {
      cache.delete(threadId)
    }
    return loaded
  })
  cache.set(threadId, request)
  return request
}
