import type { DaemonRuntimeInfo } from '@cowoo/shared'
import { useEffect } from 'react'
import { refreshThreadHistory } from '@/state/thread-history-cache'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useThreadStatusStore } from '@/state/thread-status-store'

export function useTurnSettlementSync(daemon: DaemonRuntimeInfo | null, threadId: string | null) {
  const status = useThreadStatusStore((s) => threadId && s.byThreadId[threadId]?.status)
  const unsettled = useThreadMessagesStore((s) =>
    Boolean(
      threadId &&
      s.messagesByThread[threadId]?.findLast(
        (message) => message.status === 'streaming' || message.turnPending
      )
    )
  )

  useEffect(() => {
    if (!daemon || !threadId || !unsettled) return
    let disposed = false
    let refreshing = false
    let timer: number | undefined
    let wait = 500
    const mismatched = status === 'idle' || status === 'paused_guard'
    const refresh = async () => {
      if (disposed || refreshing) return
      window.clearTimeout(timer)
      if (document.visibilityState === 'hidden') return
      refreshing = true
      await refreshThreadHistory(daemon, threadId)
      refreshing = false
      // Another daemon can finish the turn after our first snapshot without sending us an event.
      if (!disposed && mismatched) {
        wait = Math.min(wait * 4, 30_000)
        timer = window.setTimeout(refresh, wait)
      }
    }
    // Allow a batched final update to arrive before repairing a mismatched timeline.
    if (mismatched) timer = window.setTimeout(refresh, wait)
    window.addEventListener('focus', refresh)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [daemon, threadId, status, unsettled])
}
