import type { GitStatusFile, RepoGitStatus, ThreadGitStatusResponse } from '@cowoo/shared'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useGitReviewAskStore } from '@/state/git-review-ask-store'
import { EMPTY_AGENTS, EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import {
  buildGroupDiffQuote,
  buildMultiFileQuotes,
  resolveFilesRoutingOptions,
  type ScopedChangedFile
} from './diff-scope-quote-builder'
import { dispatchDiffQuotesToComposer } from './diff-selection-dispatch'

export function scopedFileKey(repoId: string, file: GitStatusFile): string {
  return `${repoId}:${file.section}:${file.path}`
}

export function useChangesScopeActions(params: {
  readonly projectId: string | null
  readonly threadId: string | null
  readonly status: ThreadGitStatusResponse | undefined
  readonly visible: boolean
}) {
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const anchorKeyRef = useRef<string | null>(null)

  const orderedFiles = useMemo<ScopedChangedFile[]>(() => {
    const out: ScopedChangedFile[] = []
    for (const repo of params.status?.repos ?? []) {
      for (const file of repo.staged) out.push({ repo, file })
      for (const file of repo.unstaged) out.push({ repo, file })
    }
    return out
  }, [params.status?.repos])

  const filesByKey = useMemo(
    () => new Map(orderedFiles.map((item) => [scopedFileKey(item.repo.repoId, item.file), item])),
    [orderedFiles]
  )

  useEffect(() => {
    setSelectedKeys((prev) => {
      if (prev.size === 0) return prev
      const next = new Set<string>()
      for (const k of prev) if (filesByKey.has(k)) next.add(k)
      return next.size === prev.size ? prev : next
    })
  }, [filesByKey])

  const clearMultiSelection = useCallback(() => {
    setSelectedKeys(new Set())
    anchorKeyRef.current = null
  }, [])

  const toggleMultiSelectFile = useCallback(
    (repo: RepoGitStatus, file: GitStatusFile, mode: 'toggle' | 'range') => {
      const key = scopedFileKey(repo.repoId, file)
      if (mode === 'range' && anchorKeyRef.current) {
        const keys = orderedFiles.map((item) => scopedFileKey(item.repo.repoId, item.file))
        const a = keys.indexOf(anchorKeyRef.current)
        const b = keys.indexOf(key)
        if (a >= 0 && b >= 0) {
          const [from, to] = a <= b ? [a, b] : [b, a]
          setSelectedKeys(new Set(keys.slice(from, to + 1)))
          return
        }
      }
      anchorKeyRef.current = key
      setSelectedKeys((prev) => {
        const next = new Set(prev)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })
    },
    [orderedFiles]
  )

  const resolveRouting = useCallback(
    (files: readonly ScopedChangedFile[]) => {
      if (!params.projectId || !params.threadId) return []
      const ws = useWorkspaceStore.getState()
      const agents = ws.agentsByProject[params.projectId] ?? EMPTY_AGENTS
      const threads = ws.threadsByProject[params.projectId] ?? EMPTY_THREADS
      const project = ws.projects.find((p) => p.id === params.projectId)
      return resolveFilesRoutingOptions({
        files,
        threads,
        agents,
        currentThreadId: ws.activeThreadId ?? params.threadId,
        managerAgentId: project?.managerAgentId
      })
    },
    [params.projectId, params.threadId]
  )

  const quoteScope = useCallback(
    async (
      files: readonly ScopedChangedFile[],
      groupMeta?: { readonly scope: 'folder' | 'repo' | 'agent'; readonly label: string }
    ) => {
      if (!params.projectId || !params.threadId || files.length === 0) return
      const options = resolveRouting(files)
      const primary = options[0]
      if (!primary) return
      const daemon = useWorkspaceStore.getState().daemon
      const quotes = groupMeta
        ? [buildGroupDiffQuote({ ...groupMeta, files, primaryRoute: primary })].filter(
            (q): q is NonNullable<typeof q> => q !== null
          )
        : await buildMultiFileQuotes({
            daemon,
            threadId: params.threadId,
            files,
            primaryRoute: primary
          })
      if (quotes.length === 0) return
      const target = dispatchDiffQuotesToComposer(params.projectId, primary, quotes)
      if (target) useGitReviewAskStore.getState().showAddedToast(target)
    },
    [params.projectId, params.threadId, resolveRouting]
  )

  const askScope = useCallback(
    async (
      files: readonly ScopedChangedFile[],
      groupMeta?: { readonly scope: 'folder' | 'repo' | 'agent'; readonly label: string }
    ) => {
      if (!params.projectId || !params.threadId || files.length === 0) return
      const options = resolveRouting(files)
      const primary = options[0]
      if (!primary) return
      const daemon = useWorkspaceStore.getState().daemon
      const quotes = groupMeta
        ? [buildGroupDiffQuote({ ...groupMeta, files, primaryRoute: primary })].filter(
            (q): q is NonNullable<typeof q> => q !== null
          )
        : await buildMultiFileQuotes({
            daemon,
            threadId: params.threadId,
            files,
            primaryRoute: primary
          })
      if (quotes.length === 0) return
      useGitReviewAskStore.getState().openScopeAsk({
        projectId: params.projectId,
        threadId: params.threadId,
        quotes,
        routingOptions: options
      })
    },
    [params.projectId, params.threadId, resolveRouting]
  )

  const selectedFiles = useMemo(
    () =>
      orderedFiles.filter((item) => selectedKeys.has(scopedFileKey(item.repo.repoId, item.file))),
    [orderedFiles, selectedKeys]
  )

  useEffect(() => {
    if (!params.visible || selectedFiles.length === 0) return
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable
      ) {
        return
      }
      if (event.key === 'Escape') {
        clearMultiSelection()
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        void askScope(selectedFiles).then(clearMultiSelection)
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'l') {
        event.preventDefault()
        void quoteScope(selectedFiles).then(clearMultiSelection)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [params.visible, selectedFiles, clearMultiSelection, askScope, quoteScope])

  return {
    selectedKeys,
    selectedFiles,
    clearMultiSelection,
    toggleMultiSelectFile,
    quoteScope,
    askScope
  }
}
