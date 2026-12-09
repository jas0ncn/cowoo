import type { DaemonRuntimeInfo } from '@cowoo/shared'
import { useEffect } from 'react'
import { useEngineOperationsStore } from '@/state/engine-operations-store'
import { useUiShellStore } from '@/state/ui-shell-store'

const POLL_INTERVAL_MS = 2000

export function useEngineOperationSync(daemon: DaemonRuntimeInfo | null): void {
  const refresh = useEngineOperationsStore((s) => s.refresh)
  const running = useEngineOperationsStore(
    (s) =>
      Object.values(s.pending).some(Boolean) ||
      Object.values(s.operations).some((operation) => operation?.status === 'running')
  )
  const viewingEngines = useUiShellStore((s) => s.settingsOpen && s.settingsSection === 'engines')

  useEffect(() => {
    if (!daemon) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function poll() {
      if (!daemon) return
      await refresh(daemon, controller.signal).catch(() => undefined)
      if (!controller.signal.aborted && (running || viewingEngines)) {
        timer = setTimeout(() => void poll(), POLL_INTERVAL_MS)
      }
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [daemon, refresh, running, viewingEngines])
}
