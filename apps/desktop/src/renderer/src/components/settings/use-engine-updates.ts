import type { EngineProbeStatus, EngineVersionUpdate } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

export function useEngineUpdates(engines: readonly EngineProbeStatus[]) {
  const daemon = useWorkspaceStore((state) => state.daemon)
  const [updates, setUpdates] = useState<EngineVersionUpdate[]>([])

  useEffect(() => {
    if (!daemon || !engines.length) return
    const controller = new AbortController()
    void daemonFetch<{ updates: EngineVersionUpdate[] }>(daemon, '/api/settings/engines/updates', {
      signal: controller.signal
    })
      .then((result) => {
        if (!controller.signal.aborted) setUpdates(result.updates)
      })
      .catch(() => {
        if (!controller.signal.aborted) setUpdates([])
      })

    return () => controller.abort()
  }, [daemon, engines])

  return (probe: EngineProbeStatus) =>
    updates.find((item) => item.engine === probe.engine && item.installedVersion === probe.version)
      ?.latestVersion
}
