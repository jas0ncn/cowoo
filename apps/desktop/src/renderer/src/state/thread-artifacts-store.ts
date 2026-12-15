import {
  ThreadArtifactsResponseSchema,
  type DaemonWsEvent,
  type ThreadArtifact,
  type ThreadArtifactsResponse
} from '@cowoo/shared'
import { useEffect } from 'react'
import { create } from 'zustand'
import { daemonFetch } from '@/lib/daemon-client'
import { useGitReviewStore } from './git-review-store'
import { useWorkspaceStore } from './workspace-store'

type ArtifactEvent = Extract<DaemonWsEvent, { kind: 'thread_artifacts_updated' }>
type Snapshot = {
  data?: ThreadArtifactsResponse
  byMessage?: ReadonlyMap<string, readonly ThreadArtifact[]>
  badge?: number
  hasGitRepos?: boolean
  error?: boolean
}

export const EMPTY_ARTIFACTS: readonly ThreadArtifact[] = Object.freeze([])
export const useThreadArtifactsStore = create<Record<string, Snapshot | undefined>>(() => ({}))
const requests = new Map<string, Promise<void>>()
const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>()

function indexMessages(data: ThreadArtifactsResponse) {
  const byMessage = new Map<string, ThreadArtifact[]>()
  for (const { artifacts } of data.turns) {
    for (const artifact of artifacts) {
      if (artifact.status === 'deleted') continue
      for (const id of new Set([artifact.latestMessageId, artifact.createdMessageId])) {
        if (!id) continue
        const items = byMessage.get(id) ?? []
        items.push(artifact)
        byMessage.set(id, items)
      }
    }
  }
  return byMessage
}

export function fetchArtifacts(threadId: string, force = false): Promise<void> | undefined {
  const daemon = useWorkspaceStore.getState().daemon
  if (!daemon) return
  const pending = requests.get(threadId)
  if (pending)
    return force ? pending.then(() => fetchArtifacts(threadId, true)).then(() => {}) : pending
  const path = `/api/threads/${encodeURIComponent(threadId)}/artifacts`
  const task = daemonFetch<unknown>(daemon, path + (force ? '?refresh=1' : ''))
    .then((payload) => {
      const data = ThreadArtifactsResponseSchema.parse(payload)
      useThreadArtifactsStore.setState({
        [threadId]: {
          data,
          byMessage: indexMessages(data),
          badge: data.totalDeliverables,
          hasGitRepos: data.hasGitRepos
        }
      })
    })
    .catch(() => {
      useThreadArtifactsStore.setState((s) => ({ [threadId]: { ...s[threadId], error: true } }))
    })
    .finally(() => {
      requests.delete(threadId)
    })
  requests.set(threadId, task)
  return task
}

export function applyArtifactUpdate(event: ArtifactEvent) {
  const { threadId, totalDeliverables, hasGitRepos } = event
  useThreadArtifactsStore.setState((s) => ({
    [threadId]: { ...s[threadId], badge: totalDeliverables, hasGitRepos }
  }))
  if (threadId !== useWorkspaceStore.getState().activeThreadId || refreshTimers.has(threadId))
    return
  refreshTimers.set(
    threadId,
    setTimeout(() => {
      refreshTimers.delete(threadId)
      const pending = requests.get(threadId)
      if (pending) void pending.then(() => fetchArtifacts(threadId))
      else void fetchArtifacts(threadId)
    }, 300)
  )
}

export async function dismissArtifact(threadId: string, id: string) {
  const daemon = useWorkspaceStore.getState().daemon
  if (!daemon) return
  await daemonFetch(
    daemon,
    `/api/threads/${encodeURIComponent(threadId)}/artifacts/${encodeURIComponent(id)}/dismiss`,
    {
      method: 'POST'
    }
  )
  await fetchArtifacts(threadId, true)
}

export function useArtifactSync(projectId: string | null, threadId: string | null) {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const workspace = useWorkspaceStore((s) =>
    s.threadsByProject[projectId ?? '']?.find(({ id }) => id === threadId)
  )
  const repos = useWorkspaceStore((s) => s.projects.find(({ id }) => id === projectId)?.repos)
  const key = JSON.stringify([
    workspace?.workspaceMode,
    workspace?.worktrees,
    workspace?.localWorkspaceSubpath,
    repos
  ])
  useEffect(() => {
    if (!threadId || !daemon) return
    void fetchArtifacts(threadId, true)
    const refresh = () => void fetchArtifacts(threadId, true)
    window.addEventListener('focus', refresh)
    const heartbeat = setInterval(() => {
      if (document.visibilityState === 'visible') void fetchArtifacts(threadId)
    }, 120_000)
    return () => {
      window.removeEventListener('focus', refresh)
      clearInterval(heartbeat)
    }
  }, [daemon, threadId, key])
}

export function useHasGitWorkspace(projectId: string | null, threadId: string | null) {
  const tracked = useThreadArtifactsStore((s) => (threadId ? s[threadId]?.hasGitRepos : undefined))
  const discovered = useGitReviewStore((s) =>
    threadId ? s.statusByThread[threadId]?.repos.length : undefined
  )
  const fallback = useWorkspaceStore((s) => {
    if (!threadId || !projectId) return false
    const thread = s.threadsByProject[projectId]?.find(({ id }) => id === threadId)
    return thread?.workspaceMode === 'worktree'
      ? thread.worktrees.length > 0
      : Boolean(s.projects.find(({ id }) => id === projectId)?.repos.some(({ isGit }) => isGit))
  })
  return tracked ?? (discovered === undefined ? fallback : discovered > 0)
}
