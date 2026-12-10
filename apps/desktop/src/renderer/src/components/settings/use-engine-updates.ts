import {
  EngineVersionUpdatesResponseSchema,
  type EngineProbeStatus,
  type EngineSelectedVersionUpdate
} from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

const EMPTY_UPDATES: readonly EngineSelectedVersionUpdate[] = []

export function useEngineUpdates(engines: readonly EngineProbeStatus[]) {
  const daemon = useWorkspaceStore((state) => state.daemon)
  const [updates, setUpdates] = useState(EMPTY_UPDATES)

  useEffect(() => {
    if (!daemon || !engines.length) return
    const controller = new AbortController()
    void daemonFetch<unknown>(daemon, '/api/settings/engines/updates', {
      signal: controller.signal
    })
      .then((result) => {
        if (!controller.signal.aborted)
          setUpdates(EngineVersionUpdatesResponseSchema.parse(result).selectedUpdates)
      })
      .catch(() => {
        if (!controller.signal.aborted) setUpdates(EMPTY_UPDATES)
      })

    return () => controller.abort()
  }, [daemon, engines])

  return (probe: EngineProbeStatus) =>
    updates.find(
      (item) =>
        item.engine === probe.engine &&
        item.executablePath === probe.executablePath &&
        item.installedVersion === probe.version
    )
}
