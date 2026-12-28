import type {
  ThreadGitCommitDetailResponse,
  ThreadGitCommitsResponse,
  ThreadGitRepoActivityResponse
} from '@cowoo/shared'
import { create } from 'zustand'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from './workspace-store'

export function commitsQueryKey(threadId: string, repoId: string, q: string): string {
  return `${threadId}:${repoId}:${q.trim().toLowerCase()}`
}

export function commitDetailKey(threadId: string, repoId: string, sha: string): string {
  return `${threadId}:${repoId}:${sha}`
}

interface GitCommitsState {
  activityByThread: Record<string, ThreadGitRepoActivityResponse>
  activityLoadingByThread: Record<string, boolean>
  commitsByKey: Record<string, ThreadGitCommitsResponse>
  commitsLoadingByKey: Record<string, boolean>
  commitsErrorByKey: Record<string, string | null>
  detailByKey: Record<string, ThreadGitCommitDetailResponse>
  detailLoadingByKey: Record<string, boolean>
  detailErrorByKey: Record<string, string | null>
  selectedRepoByThread: Record<string, string | null>
  setSelectedRepo(threadId: string, repoId: string | null): void
  fetchRepoActivity(
    threadId: string,
    force?: boolean
  ): Promise<ThreadGitRepoActivityResponse | null>
  fetchCommits(
    threadId: string,
    repoId: string,
    opts?: { readonly q?: string; readonly append?: boolean; readonly force?: boolean }
  ): Promise<ThreadGitCommitsResponse | null>
  fetchCommitDetail(
    threadId: string,
    repoId: string,
    sha: string,
    force?: boolean
  ): Promise<ThreadGitCommitDetailResponse | null>
  invalidateThread(threadId: string): void
}

export const useGitCommitsStore = create<GitCommitsState>((set, get) => ({
  activityByThread: {},
  activityLoadingByThread: {},
  commitsByKey: {},
  commitsLoadingByKey: {},
  commitsErrorByKey: {},
  detailByKey: {},
  detailLoadingByKey: {},
  detailErrorByKey: {},
  selectedRepoByThread: {},

  setSelectedRepo(threadId, repoId) {
    set((s) => ({ selectedRepoByThread: { ...s.selectedRepoByThread, [threadId]: repoId } }))
  },

  async fetchRepoActivity(threadId, force = false) {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !threadId) return null
    const existing = get().activityByThread[threadId]
    if (!force && (existing || get().activityLoadingByThread[threadId])) return existing ?? null
    set((s) => ({ activityLoadingByThread: { ...s.activityLoadingByThread, [threadId]: true } }))
    try {
      const next = await daemonFetch<ThreadGitRepoActivityResponse>(
        daemon,
        `/api/threads/${encodeURIComponent(threadId)}/git/commits/summary`
      )
      set((s) => ({ activityByThread: { ...s.activityByThread, [threadId]: next } }))
      return next
    } catch {
      return null
    } finally {
      set((s) => ({ activityLoadingByThread: { ...s.activityLoadingByThread, [threadId]: false } }))
    }
  },

  async fetchCommits(threadId, repoId, opts) {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !threadId || !repoId) return null
    const q = opts?.q?.trim() ?? ''
    const key = commitsQueryKey(threadId, repoId, q)
    const prev = get().commitsByKey[key]
    if (!opts?.force && !opts?.append && prev) return prev
    if (get().commitsLoadingByKey[key]) return prev ?? null
    const cursor = opts?.append ? prev?.nextCursor : null
    if (opts?.append && !cursor) return prev ?? null

    set((s) => ({
      commitsLoadingByKey: { ...s.commitsLoadingByKey, [key]: true },
      commitsErrorByKey: { ...s.commitsErrorByKey, [key]: null }
    }))
    try {
      const params = new URLSearchParams({ repoId, limit: '20' })
      if (q) params.set('q', q)
      if (cursor) params.set('cursor', cursor)
      const next = await daemonFetch<ThreadGitCommitsResponse>(
        daemon,
        `/api/threads/${encodeURIComponent(threadId)}/git/commits?${params}`
      )
      const merged: ThreadGitCommitsResponse =
        opts?.append && prev
          ? {
              ...next,
              commits: [
                ...prev.commits,
                ...next.commits.filter((item) => !prev.commits.some((p) => p.sha === item.sha))
              ]
            }
          : next
      set((s) => ({ commitsByKey: { ...s.commitsByKey, [key]: merged } }))
      return merged
    } catch (error) {
      set((s) => ({
        commitsErrorByKey: {
          ...s.commitsErrorByKey,
          [key]: error instanceof Error ? error.message : String(error)
        }
      }))
      return null
    } finally {
      set((s) => ({ commitsLoadingByKey: { ...s.commitsLoadingByKey, [key]: false } }))
    }
  },

  async fetchCommitDetail(threadId, repoId, sha, force = false) {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !threadId || !repoId || !sha) return null
    const key = commitDetailKey(threadId, repoId, sha)
    const prev = get().detailByKey[key]
    if (!force && prev) return prev
    if (get().detailLoadingByKey[key]) return prev ?? null
    set((s) => ({
      detailLoadingByKey: { ...s.detailLoadingByKey, [key]: true },
      detailErrorByKey: { ...s.detailErrorByKey, [key]: null }
    }))
    try {
      const params = new URLSearchParams({ repoId })
      const next = await daemonFetch<ThreadGitCommitDetailResponse>(
        daemon,
        `/api/threads/${encodeURIComponent(threadId)}/git/commits/${encodeURIComponent(sha)}/files?${params}`
      )
      set((s) => ({ detailByKey: { ...s.detailByKey, [key]: next } }))
      return next
    } catch (error) {
      set((s) => ({
        detailErrorByKey: {
          ...s.detailErrorByKey,
          [key]: error instanceof Error ? error.message : String(error)
        }
      }))
      return null
    } finally {
      set((s) => ({ detailLoadingByKey: { ...s.detailLoadingByKey, [key]: false } }))
    }
  },

  invalidateThread(threadId) {
    const prefix = `${threadId}:`
    set((s) => {
      const nextActivity = { ...s.activityByThread }
      delete nextActivity[threadId]
      const nextCommits = Object.fromEntries(
        Object.entries(s.commitsByKey).filter(([k]) => !k.startsWith(prefix))
      )
      const nextDetails = Object.fromEntries(
        Object.entries(s.detailByKey).filter(([k]) => !k.startsWith(prefix))
      )
      return {
        activityByThread: nextActivity,
        commitsByKey: nextCommits,
        detailByKey: nextDetails
      }
    })
  }
}))
