import type { RepoGitStatus, ThreadGitStatusResponse } from '@cowoo/shared'
import { useCallback, useEffect, useState } from 'react'
import { hasAgentAttribution, type ChangesGroupMode } from './git-agent-groups'

interface ChangesGroupPreference {
  readonly mode: ChangesGroupMode
  readonly source: 'auto' | 'manual'
}

// Persist per-thread group mode across auto-refreshes and thread-switch remounts during a session.
const preferenceByThread = new Map<string, ChangesGroupPreference>()

export function resetChangesGroupPreferences(): void {
  preferenceByThread.clear()
}

export function resolveInitialDirectGroupMode(
  repos: readonly RepoGitStatus[],
  directAgentId: string | null
): ChangesGroupMode {
  return directAgentId && hasAgentAttribution(repos, directAgentId) ? 'agent' : 'repo'
}

export function readEffectiveChangesGroupMode(params: {
  readonly threadId: string | null
  readonly directAgentId: string | null
  readonly status: ThreadGitStatusResponse | undefined
}): ChangesGroupMode {
  const { threadId, directAgentId, status } = params
  if (threadId) {
    const stored = preferenceByThread.get(threadId)
    if (stored) return stored.mode
  }
  if (!directAgentId) return 'repo'
  return status ? resolveInitialDirectGroupMode(status.repos, directAgentId) : 'repo'
}

export function commitAutoChangesGroupMode(params: {
  readonly threadId: string | null
  readonly directAgentId: string | null
  readonly status: ThreadGitStatusResponse | undefined
  readonly loading: boolean
  readonly visible: boolean
}): ChangesGroupMode | null {
  const { threadId, directAgentId, status, loading, visible } = params
  if (!threadId || !directAgentId || !visible || preferenceByThread.has(threadId)) return null
  if (!status || loading || status.totalFiles === 0) return null
  const mode = resolveInitialDirectGroupMode(status.repos, directAgentId)
  preferenceByThread.set(threadId, { mode, source: 'auto' })
  return mode
}

export function setManualChangesGroupMode(threadId: string | null, mode: ChangesGroupMode): void {
  if (threadId) preferenceByThread.set(threadId, { mode, source: 'manual' })
}

export function useChangesGroupMode(params: {
  readonly threadId: string | null
  readonly directAgentId: string | null
  readonly status: ThreadGitStatusResponse | undefined
  readonly loading: boolean
  readonly visible: boolean
}): readonly [ChangesGroupMode, (nextMode: ChangesGroupMode) => void] {
  const { threadId, directAgentId, status, loading, visible } = params
  const [fallbackMode, setFallbackMode] = useState<ChangesGroupMode>('repo')
  const [, setVersion] = useState(0)

  useEffect(() => {
    const committed = commitAutoChangesGroupMode({
      threadId,
      directAgentId,
      status,
      loading,
      visible
    })
    if (committed) setVersion((v) => v + 1)
  }, [threadId, directAgentId, status, loading, visible])

  const setGroupMode = useCallback(
    (nextMode: ChangesGroupMode) => {
      if (threadId) {
        setManualChangesGroupMode(threadId, nextMode)
        setVersion((v) => v + 1)
      } else {
        setFallbackMode(nextMode)
      }
    },
    [threadId]
  )

  const groupMode = threadId
    ? readEffectiveChangesGroupMode({ threadId, directAgentId, status })
    : fallbackMode
  return [groupMode, setGroupMode] as const
}
