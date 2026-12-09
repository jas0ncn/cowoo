import type { EngineProbeStatus, EngineVersionUpdatesResponse } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

const EMPTY_UPDATES: EngineVersionUpdatesResponse = { updates: [], managedUpdates: [] }

export function useEngineUpdates(engines: readonly EngineProbeStatus[]) {
  const daemon = useWorkspaceStore((state) => state.daemon)
  const [updates, setUpdates] = useState(EMPTY_UPDATES)

  useEffect(() => {
    if (!daemon || !engines.length) return
    const controller = new AbortController()
    void daemonFetch<EngineVersionUpdatesResponse>(daemon, '/api/settings/engines/updates', {
      signal: controller.signal
    })
      .then((result) => {
        if (!controller.signal.aborted) setUpdates(result)
      })
      .catch(() => {
        if (!controller.signal.aborted) setUpdates(EMPTY_UPDATES)
      })

    return () => controller.abort()
  }, [daemon, engines])

  return (probe: EngineProbeStatus, managedVersion?: string) => ({
    latestVersion: updates.updates.find(
      (item) => item.engine === probe.engine && item.installedVersion === probe.version
    )?.latestVersion,
    latestManagedVersion: updates.managedUpdates?.find(
      (item) => item.engine === probe.engine && item.installedVersion === managedVersion
    )?.latestVersion
  })
}
