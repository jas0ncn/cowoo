import { writeDiagnosticLog } from '@cowoo/shared'
import type { DaemonRuntimeInfo, DaemonWsEvent } from '@cowoo/shared'
import { useEffect } from 'react'
import { ensureThreadHistory, setHistoryConnection } from '@/state/thread-history-cache'
import { useThreadStatusStore } from '@/state/thread-status-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import {
  refreshTelegramOverview,
  setTelegramDaemon,
  setTelegramDaemonLive
} from '@/state/telegram-connectors-store'

import { createDaemonEventBatch } from './daemon-event-batch'

export function useDaemonWebSocket(
  daemon: DaemonRuntimeInfo | null,
  onBatch: (events: readonly DaemonWsEvent[]) => void
): void {
  useEffect(() => {
    setTelegramDaemon(daemon)
    if (!daemon) {
      return
    }
    let disconnected = false
    let disposed = false
    let socket: WebSocket | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    const batch = createDaemonEventBatch(onBatch)

    const connect = () => {
      if (disposed) {
        return
      }
      const ws = new WebSocket(
        window.cowooDesktop?.getDaemonWebSocketUrl?.() ??
          `ws://${daemon.host}:${daemon.port}/ws?token=${encodeURIComponent(daemon.token)}`
      )
      socket = ws
      let malformedFrameReported = false

      ws.addEventListener('open', () => {
        if (disposed) return
        setTelegramDaemonLive(daemon, true)
        void refreshTelegramOverview(daemon)
        setHistoryConnection(daemon, true)
        const activeThread = useWorkspaceStore.getState().activeThreadId
        if (activeThread) void ensureThreadHistory(daemon, activeThread)
        if (disconnected) {
          void useThreadStatusStore.getState().syncFromDaemon(daemon)
          writeDiagnosticLog(console.info, 'renderer', 'daemon_connection_restored')
        }
        disconnected = false
      })

      ws.addEventListener('message', (event) => {
        if (disposed) return
        let parsed: DaemonWsEvent
        try {
          parsed = JSON.parse(String(event.data)) as DaemonWsEvent
        } catch {
          if (!malformedFrameReported)
            writeDiagnosticLog(console.warn, 'renderer', 'malformed_daemon_event')
          malformedFrameReported = true
          return
        }
        batch.enqueue(parsed)
      })

      ws.addEventListener('close', ({ code, wasClean }) => {
        if (!disposed) {
          setTelegramDaemonLive(daemon, false)
          batch.flush()
          setHistoryConnection(daemon, false)
          if (!disconnected)
            writeDiagnosticLog(console.warn, 'renderer', 'daemon_connection_closed', {
              code,
              wasClean
            })
          disconnected = true
          reconnectTimer = setTimeout(connect, 1_500)
        }
      })
    }

    connect()
    return () => {
      disposed = true
      setHistoryConnection(daemon, false)
      if (reconnectTimer) {
        clearTimeout(reconnectTimer)
      }
      batch.cancel()
      socket?.close()
    }
  }, [daemon, onBatch])
}
