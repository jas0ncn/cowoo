import type { GitCommitResponse, GitStageFilesInput, ThreadGitStatusResponse } from '@cowoo/shared'
import { create } from 'zustand'
import { daemonFetch } from '@/lib/daemon-client'
import { useGitCommitsStore } from './git-commits-store'
import { useWorkspaceStore } from './workspace-store'

interface GitReviewState {
  statusByThread: Record<string, ThreadGitStatusResponse>
  loadingByThread: Record<string, boolean>
  errorByThread: Record<string, string | null>
  revisionByThread: Record<string, number>
  refreshStatus(
    threadId: string,
    options?: {
      readonly force?: boolean
      readonly minIntervalMs?: number
      readonly context?: string
    }
  ): Promise<ThreadGitStatusResponse | null>
  stageFiles(threadId: string, input: GitStageFilesInput): Promise<ThreadGitStatusResponse | null>
  unstageFiles(threadId: string, input: GitStageFilesInput): Promise<ThreadGitStatusResponse | null>
  discardFiles(
    threadId: string,
    repoId: string,
    paths: string[]
  ): Promise<ThreadGitStatusResponse | null>
  commitRepo(threadId: string, repoId: string, message: string): Promise<GitCommitResponse | null>
}

const contextByThread = new Map<string, string>()
const requestSeqByThread = new Map<string, number>()
const lastFetchedAtByThread = new Map<string, number>()
const inFlightByThread = new Set<string>()

function applyStatus(
  set: (fn: (s: GitReviewState) => Partial<GitReviewState>) => void,
  threadId: string,
  status: ThreadGitStatusResponse
): void {
  lastFetchedAtByThread.set(threadId, Date.now())
  set((s) => ({
    statusByThread: { ...s.statusByThread, [threadId]: status },
    errorByThread: { ...s.errorByThread, [threadId]: null },
    revisionByThread: { ...s.revisionByThread, [threadId]: (s.revisionByThread[threadId] ?? 0) + 1 }
  }))
}

export const useGitReviewStore = create<GitReviewState>((set, get) => ({
  statusByThread: {},
  loadingByThread: {},
  errorByThread: {},
  revisionByThread: {},

  async refreshStatus(threadId, options) {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !threadId) return null
    const contextChanged =
      options?.context !== undefined && options.context !== contextByThread.get(threadId)
    if (options?.context !== undefined) contextByThread.set(threadId, options.context)
    if (!options?.force && !contextChanged) {
      if (inFlightByThread.has(threadId)) {
        return get().statusByThread[threadId] ?? null
      }
      const minInterval = options?.minIntervalMs ?? 0
      const lastFetched = lastFetchedAtByThread.get(threadId) ?? 0
      if (minInterval > 0 && Date.now() - lastFetched < minInterval) {
        return get().statusByThread[threadId] ?? null
      }
    }
    const seq = (requestSeqByThread.get(threadId) ?? 0) + 1
    requestSeqByThread.set(threadId, seq)
    inFlightByThread.add(threadId)
    set((s) => ({
      loadingByThread: { ...s.loadingByThread, [threadId]: true },
      errorByThread: { ...s.errorByThread, [threadId]: null }
    }))
    try {
      const next = await daemonFetch<ThreadGitStatusResponse>(
        daemon,
        `/api/threads/${encodeURIComponent(threadId)}/git/status`
      )
      if (requestSeqByThread.get(threadId) === seq) {
        applyStatus(set, threadId, next)
      }
      return next
    } catch (error) {
      if (requestSeqByThread.get(threadId) === seq) {
        set((s) => ({
          errorByThread: {
            ...s.errorByThread,
            [threadId]: error instanceof Error ? error.message : String(error)
          }
        }))
      }
      return null
    } finally {
      if (requestSeqByThread.get(threadId) === seq) {
        inFlightByThread.delete(threadId)
        set((s) => ({ loadingByThread: { ...s.loadingByThread, [threadId]: false } }))
      }
    }
  },

  async stageFiles(threadId, input) {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !threadId) return null
    const next = await daemonFetch<ThreadGitStatusResponse>(
      daemon,
      `/api/threads/${encodeURIComponent(threadId)}/git/stage`,
      { method: 'POST', body: JSON.stringify(input) }
    )
    applyStatus(set, threadId, next)
    return next
  },

  async unstageFiles(threadId, input) {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !threadId) return null
    const next = await daemonFetch<ThreadGitStatusResponse>(
      daemon,
      `/api/threads/${encodeURIComponent(threadId)}/git/unstage`,
      { method: 'POST', body: JSON.stringify(input) }
    )
    applyStatus(set, threadId, next)
    return next
  },

  async discardFiles(threadId, repoId, paths) {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !threadId) return null
    const next = await daemonFetch<ThreadGitStatusResponse>(
      daemon,
      `/api/threads/${encodeURIComponent(threadId)}/git/discard`,
      { method: 'POST', body: JSON.stringify({ repoId, paths }) }
    )
    applyStatus(set, threadId, next)
    return next
  },

  async commitRepo(threadId, repoId, message) {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !threadId) return null
    const result = await daemonFetch<GitCommitResponse>(
      daemon,
      `/api/threads/${encodeURIComponent(threadId)}/git/commit`,
      { method: 'POST', body: JSON.stringify({ repoId, message }) }
    )
    applyStatus(set, threadId, result.status)
    useGitCommitsStore.getState().invalidateThread(threadId)
    return result
  }
}))
