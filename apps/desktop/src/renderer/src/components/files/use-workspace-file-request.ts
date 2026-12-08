import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

export interface BrowserWorkspace {
  projectId: string
  threadId: string | null
}

export function useWorkspaceFileRequest<T>(
  workspace: BrowserWorkspace,
  operation: 'tree' | 'preview' | 'mentions',
  path: string,
  enabled = true,
  keepPrevious = false,
  onResult?: (result: { data: T } | { error: string }, elapsedMs: number) => void,
  reloadToken = 0
) {
  const reportResult = useEffectEvent(
    (result: { data: T } | { error: string }, elapsedMs: number) => onResult?.(result, elapsedMs)
  )
  const daemon = useWorkspaceStore((s) => s.daemon)
  const worktrees = useWorkspaceStore((s) => {
    const thread = s.threadsByProject[workspace.projectId]?.find(
      (item) => item.id === workspace.threadId
    )
    return thread?.workspaceMode === 'worktree' ? thread.worktrees : undefined
  })
  const repos = useWorkspaceStore((s) =>
    worktrees ? undefined : s.projects.find((project) => project.id === workspace.projectId)?.repos
  )
  const scope = useMemo(
    () => JSON.stringify(worktrees ? ['worktree', worktrees] : ['local', repos]),
    [worktrees, repos]
  )
  const params = new URLSearchParams({ path })
  if (workspace.threadId) params.set('threadId', workspace.threadId)
  const url = `/api/projects/${encodeURIComponent(workspace.projectId)}/files/${operation}?${params}`
  const [result, setResult] = useState<{ url: string; scope: string; data?: T; error?: string }>()
  const requestScope = keepPrevious && result?.url === url ? result.scope : scope
  useEffect(() => {
    if (!daemon || !enabled) return
    const abort = new AbortController()
    const fetchResult = () => {
      const startedAt = performance.now()
      const settle = (settled: { data: T } | { error: string }) => {
        if (abort.signal.aborted) return
        setResult({ url, scope: requestScope, ...settled })
        reportResult(settled, performance.now() - startedAt)
      }
      void daemonFetch<T>(daemon, url, { signal: abort.signal }).then(
        (data) => settle({ data }),
        (error: unknown) => settle({ error: String(error) })
      )
    }
    const timer = operation === 'mentions' ? setTimeout(fetchResult, 90) : undefined
    if (timer === undefined) fetchResult()
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [daemon, url, requestScope, enabled, operation, reloadToken])
  if (result?.url !== url) return undefined
  const stale = result.scope !== scope
  return stale && !keepPrevious ? undefined : { ...result, stale }
}
