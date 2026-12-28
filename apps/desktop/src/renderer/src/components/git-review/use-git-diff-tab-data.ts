import type {
  GitDiffLineAttribution,
  GitFileStatus,
  ThreadGitCommitFileDiffResponse,
  ThreadGitFileDiffResponse
} from '@cowoo/shared'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { daemonFetch } from '@/lib/daemon-client'
import { commitDetailKey, useGitCommitsStore } from '@/state/git-commits-store'
import { useGitReviewStore } from '@/state/git-review-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { WorkspaceGitDiffTab } from '@/state/workspace-tool-tabs'
import { flattenChangedEntries } from './git-change-tree'

export interface UnifiedTabDiff {
  readonly status: GitFileStatus
  readonly additions: number
  readonly deletions: number
  readonly patch: string
  readonly truncated: boolean
  readonly isBinary: boolean
  readonly workspaceFilePath: string
  readonly lineAttributions?: readonly GitDiffLineAttribution[]
  readonly currentFileExists: boolean
  readonly commitShortSha?: string
  readonly commitSubject?: string
  readonly commitAuthorName?: string
}

export function useGitDiffTabData(tab: WorkspaceGitDiffTab, active: boolean) {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const status = useGitReviewStore((s) => s.statusByThread[tab.threadId])
  const revision = useGitReviewStore((s) => s.revisionByThread[tab.threadId] ?? 0)
  const isCommit = Boolean(tab.commitSha)
  const detailKey = tab.commitSha ? commitDetailKey(tab.threadId, tab.repoId, tab.commitSha) : ''
  const commitDetail = useGitCommitsStore((s) => (detailKey ? s.detailByKey[detailKey] : undefined))

  const [diff, setDiff] = useState<UnifiedTabDiff | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const seqRef = useRef(0)

  useEffect(() => {
    if (!active || !tab.commitSha) return
    void useGitCommitsStore.getState().fetchCommitDetail(tab.threadId, tab.repoId, tab.commitSha)
  }, [active, tab.threadId, tab.repoId, tab.commitSha])

  const refreshDiff = useCallback(async () => {
    if (!daemon) return
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    try {
      if (tab.commitSha) {
        const params = new URLSearchParams({ repoId: tab.repoId, path: tab.path })
        if (tab.originalPath) params.set('originalPath', tab.originalPath)
        const res = await daemonFetch<ThreadGitCommitFileDiffResponse>(
          daemon,
          `/api/threads/${encodeURIComponent(tab.threadId)}/git/commits/${encodeURIComponent(tab.commitSha)}/diff?${params}`
        )
        if (seq === seqRef.current) {
          setDiff({
            status: res.status,
            additions: res.additions,
            deletions: res.deletions,
            patch: res.patch,
            truncated: res.truncated,
            isBinary: res.isBinary,
            workspaceFilePath: res.workspaceFilePath,
            currentFileExists: res.currentFileExists,
            commitShortSha: res.commitShortSha,
            commitSubject: res.commitSubject,
            commitAuthorName: res.commitAuthorName
          })
        }
      } else {
        const params = new URLSearchParams({
          repoId: tab.repoId,
          path: tab.path,
          section: tab.section
        })
        const res = await daemonFetch<ThreadGitFileDiffResponse>(
          daemon,
          `/api/threads/${encodeURIComponent(tab.threadId)}/git/diff?${params}`
        )
        if (seq === seqRef.current) {
          setDiff({
            status: res.status,
            additions: res.additions,
            deletions: res.deletions,
            patch: res.patch,
            truncated: res.truncated,
            isBinary: res.isBinary,
            workspaceFilePath: res.workspaceFilePath,
            lineAttributions: res.lineAttributions,
            currentFileExists: res.status !== 'deleted'
          })
        }
      }
    } catch (err) {
      if (seq === seqRef.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }, [daemon, tab.threadId, tab.repoId, tab.path, tab.section, tab.commitSha, tab.originalPath])

  useEffect(() => {
    if (!active) return
    void refreshDiff()
  }, [active, isCommit ? 0 : revision, refreshDiff])

  const workingEntries = useMemo(
    () => (isCommit ? [] : flattenChangedEntries(status?.repos ?? [])),
    [isCommit, status?.repos]
  )
  const commitFiles = commitDetail?.files ?? []
  const fileCount = isCommit ? commitFiles.length : workingEntries.length
  const currentIdx = isCommit
    ? commitFiles.findIndex((f) => f.path === tab.path)
    : workingEntries.findIndex(
        (e) => e.repoId === tab.repoId && e.file.path === tab.path && e.file.section === tab.section
      )

  const navigateFile = useCallback(
    (delta: -1 | 1) => {
      if (fileCount === 0) return
      const base = currentIdx >= 0 ? currentIdx : 0
      const nextIdx = (base + delta + fileCount) % fileCount
      if (isCommit && tab.commitSha) {
        const target = commitFiles[nextIdx]
        if (!target) return
        useUiShellStore.getState().openTool({
          kind: 'git-diff',
          projectId: tab.projectId,
          threadId: tab.threadId,
          repoId: tab.repoId,
          repoName: tab.repoName,
          path: target.path,
          ...(target.originalPath ? { originalPath: target.originalPath } : {}),
          section: 'staged',
          commitSha: tab.commitSha,
          commitShortSha: tab.commitShortSha ?? diff?.commitShortSha,
          commitSubject: tab.commitSubject ?? diff?.commitSubject
        })
        return
      }
      const target = workingEntries[nextIdx]
      if (!target) return
      useUiShellStore.getState().openTool({
        kind: 'git-diff',
        projectId: tab.projectId,
        threadId: tab.threadId,
        repoId: target.repoId,
        repoName: target.repoName,
        path: target.file.path,
        section: target.file.section
      })
    },
    [fileCount, currentIdx, isCommit, tab, commitFiles, workingEntries, diff]
  )

  return { status, diff, loading, error, fileCount, currentIdx, navigateFile }
}
