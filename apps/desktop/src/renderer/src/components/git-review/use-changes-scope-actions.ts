import type { GitStatusFile, RepoGitStatus, ThreadGitStatusResponse } from '@cowoo/shared'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useGitReviewAskStore } from '@/state/git-review-ask-store'
import { EMPTY_AGENTS, EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import {
  computeDragRangeSelection,
  computeFileClickSelection,
  computeFolderClickSelection,
  flattenVisualScopedFiles,
  scopedFileKey
} from './changes-selection-order'
import {
  buildGroupDiffQuote,
  buildMultiFileQuotes,
  resolveFilesRoutingOptions,
  type ScopedChangedFile
} from './diff-scope-quote-builder'
import { dispatchDiffQuotesToComposer } from './diff-selection-dispatch'
import type { ChangesGroupMode } from './git-agent-groups'

export { scopedFileKey } from './changes-selection-order'

type ScopeGroupMeta = { readonly scope: 'folder' | 'repo' | 'agent'; readonly label: string }

export function useChangesScopeActions(params: {
  readonly projectId: string | null
  readonly threadId: string | null
  readonly status: ThreadGitStatusResponse | undefined
  readonly groupMode: ChangesGroupMode
  readonly treeMode: boolean
  readonly preferredAgentId?: string | null
  readonly activeFileKey: string | null
  readonly visible: boolean
}) {
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const anchorKeyRef = useRef<string | null>(null)

  const orderedFiles = useMemo<ScopedChangedFile[]>(
    () =>
      flattenVisualScopedFiles(
        params.status?.repos ?? [],
        params.groupMode,
        params.treeMode,
        params.preferredAgentId
      ),
    [params.status?.repos, params.groupMode, params.treeMode, params.preferredAgentId]
  )

  const orderedKeys = useMemo(
    () => orderedFiles.map((item) => scopedFileKey(item.repo.repoId, item.file)),
    [orderedFiles]
  )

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

  const clearMultiSelection = useCallback((nextAnchorKey?: string | null) => {
    setSelectedKeys(new Set())
    anchorKeyRef.current = nextAnchorKey ?? null
  }, [])

  const toggleMultiSelectFile = useCallback(
    (repo: RepoGitStatus, file: GitStatusFile, mode: 'toggle' | 'range') => {
      const clickedKey = scopedFileKey(repo.repoId, file)
      setSelectedKeys((prev) => {
        const result = computeFileClickSelection({
          orderedKeys,
          selectedKeys: prev,
          anchorKey: anchorKeyRef.current,
          activeFileKey: params.activeFileKey,
          clickedKey,
          mode
        })
        anchorKeyRef.current = result.anchorKey
        return result.selectedKeys
      })
    },
    [orderedKeys, params.activeFileKey]
  )

  const toggleMultiSelectFolder = useCallback(
    (repo: RepoGitStatus, files: readonly GitStatusFile[], mode: 'toggle' | 'range') => {
      const folderKeys = files.map((file) => scopedFileKey(repo.repoId, file))
      setSelectedKeys((prev) => {
        const result = computeFolderClickSelection({
          orderedKeys,
          selectedKeys: prev,
          anchorKey: anchorKeyRef.current,
          activeFileKey: params.activeFileKey,
          folderKeys,
          mode
        })
        anchorKeyRef.current = result.anchorKey
        return result.selectedKeys
      })
    },
    [orderedKeys, params.activeFileKey]
  )

  const applyDragRange = useCallback(
    (
      startKeys: readonly string[],
      currentKeys: readonly string[],
      baseSelection: ReadonlySet<string> | null
    ) => {
      anchorKeyRef.current = startKeys[0] ?? null
      setSelectedKeys(
        computeDragRangeSelection({ orderedKeys, startKeys, currentKeys, baseSelection })
      )
    },
    [orderedKeys]
  )

  const buildQuotesForScope = useCallback(
    async (files: readonly ScopedChangedFile[], groupMeta?: ScopeGroupMeta) => {
      if (!params.projectId || !params.threadId || files.length === 0) return null
      const ws = useWorkspaceStore.getState()
      const options = resolveFilesRoutingOptions({
        files,
        threads: ws.threadsByProject[params.projectId] ?? EMPTY_THREADS,
        agents: ws.agentsByProject[params.projectId] ?? EMPTY_AGENTS,
        currentThreadId: ws.activeThreadId ?? params.threadId,
        managerAgentId: ws.projects.find((p) => p.id === params.projectId)?.managerAgentId
      })
      const primary = options[0]
      if (!primary) return null
      const quotes = groupMeta
        ? [buildGroupDiffQuote({ ...groupMeta, files, primaryRoute: primary })].filter(
            (q): q is NonNullable<typeof q> => q !== null
          )
        : await buildMultiFileQuotes({
            daemon: ws.daemon,
            threadId: params.threadId,
            files,
            primaryRoute: primary
          })
      return quotes.length > 0 ? { options, primary, quotes } : null
    },
    [params.projectId, params.threadId]
  )

  const quoteScope = useCallback(
    async (files: readonly ScopedChangedFile[], groupMeta?: ScopeGroupMeta) => {
      if (!params.projectId) return
      const built = await buildQuotesForScope(files, groupMeta)
      if (!built) return
      const target = dispatchDiffQuotesToComposer(params.projectId, built.primary, built.quotes)
      if (target) useGitReviewAskStore.getState().showAddedToast(target)
    },
    [params.projectId, buildQuotesForScope]
  )

  const askScope = useCallback(
    async (files: readonly ScopedChangedFile[], groupMeta?: ScopeGroupMeta) => {
      if (!params.projectId || !params.threadId) return
      const built = await buildQuotesForScope(files, groupMeta)
      if (!built) return
      useGitReviewAskStore.getState().openScopeAsk({
        projectId: params.projectId,
        threadId: params.threadId,
        quotes: built.quotes,
        routingOptions: built.options
      })
    },
    [params.projectId, params.threadId, buildQuotesForScope]
  )

  const selectedFiles = useMemo(() => {
    const out: ScopedChangedFile[] = []
    const seen = new Set<string>()
    for (const item of orderedFiles) {
      const key = scopedFileKey(item.repo.repoId, item.file)
      if (selectedKeys.has(key) && !seen.has(key)) {
        seen.add(key)
        out.push(item)
      }
    }
    return out
  }, [orderedFiles, selectedKeys])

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
        void askScope(selectedFiles).then(() => clearMultiSelection())
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'l') {
        event.preventDefault()
        void quoteScope(selectedFiles).then(() => clearMultiSelection())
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
    toggleMultiSelectFolder,
    applyDragRange,
    quoteScope,
    askScope
  }
}
