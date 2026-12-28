import type {
  GitCommitChangedFile,
  GitCommitSummary,
  GitStatusFile,
  ThreadGitCommitDetailResponse
} from '@cowoo/shared'
import { useEffect, useMemo, useState } from 'react'
import { useGitReviewAskStore } from '@/state/git-review-ask-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import {
  buildCommitFileQuote,
  buildCommitSelectionQuotes,
  buildCommitWholeQuote,
  resolveCommitRoutingOptions
} from './commit-quote-builder'
import { dispatchDiffQuotesToComposer } from './diff-selection-dispatch'
import type { GitFileSelectModifiers } from './GitChangeFileRow'

export function useCommitDetailActions(params: {
  readonly projectId: string
  readonly threadId: string
  readonly repoId: string
  readonly repoName: string
  readonly meta: GitCommitSummary
  readonly detail: ThreadGitCommitDetailResponse | undefined
  readonly files: readonly GitCommitChangedFile[]
  readonly pinned: boolean
  onDismiss(): void
}) {
  const { projectId, threadId, repoId, repoName, meta, detail, files, pinned, onDismiss } = params
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set())
  const [anchorPath, setAnchorPath] = useState<string | null>(null)

  useEffect(() => {
    setSelectedPaths(new Set())
    setAnchorPath(null)
  }, [threadId, repoId, meta.sha])

  const selectedFileKeys = useMemo(
    () => new Set(Array.from(selectedPaths, (p) => `staged:${p}`)),
    [selectedPaths]
  )

  const openCommitFile = (
    file: Pick<GitCommitChangedFile, 'path' | 'originalPath'>,
    pin: boolean
  ) => {
    useUiShellStore.getState().openTool({
      kind: 'git-diff',
      projectId,
      threadId,
      repoId,
      repoName,
      path: file.path,
      ...(file.originalPath ? { originalPath: file.originalPath } : {}),
      section: 'staged',
      commitSha: meta.sha,
      commitShortSha: meta.shortSha,
      commitSubject: meta.subject,
      ...(pin && { pinned: true as const })
    })
    if (!pinned && pin) onDismiss()
  }

  const sendQuotes = (quotes: ReturnType<typeof buildCommitSelectionQuotes>, ask: boolean) => {
    const routingOptions = resolveCommitRoutingOptions(projectId, threadId)
    const primary = routingOptions[0]
    if (!primary || quotes.length === 0) return
    if (ask) {
      useGitReviewAskStore.getState().openScopeAsk({ projectId, threadId, quotes, routingOptions })
      return
    }
    const target = dispatchDiffQuotesToComposer(projectId, primary, quotes)
    if (target) useGitReviewAskStore.getState().showAddedToast(target)
  }

  const quoteWholeCommit = (ask: boolean) => {
    const primaryRoute = resolveCommitRoutingOptions(projectId, threadId)[0]
    sendQuotes(
      [
        buildCommitWholeQuote({
          repoId,
          repoName,
          commit: meta,
          files,
          totalAdditions: detail?.totalAdditions,
          totalDeletions: detail?.totalDeletions,
          primaryRoute
        })
      ],
      ask
    )
  }

  const quoteFileAction = (file: GitStatusFile, ask: boolean) => {
    const primaryRoute = resolveCommitRoutingOptions(projectId, threadId)[0]
    sendQuotes(
      [
        buildCommitFileQuote({
          repoId,
          repoName,
          commitSha: meta.sha,
          commitShortSha: meta.shortSha,
          commitSubject: meta.subject,
          file,
          primaryRoute
        })
      ],
      ask
    )
  }

  const quoteFolderAction = (folderFiles: GitStatusFile[], ask: boolean) => {
    const primaryRoute = resolveCommitRoutingOptions(projectId, threadId)[0]
    sendQuotes(
      buildCommitSelectionQuotes({
        repoId,
        repoName,
        commit: meta,
        files: folderFiles,
        primaryRoute
      }),
      ask
    )
  }

  const onSelectFile = (file: GitStatusFile, mod: GitFileSelectModifiers) => {
    if (mod.range && anchorPath) {
      const a = files.findIndex((f) => f.path === anchorPath)
      const b = files.findIndex((f) => f.path === file.path)
      if (a >= 0 && b >= 0) {
        const next = new Set(selectedPaths)
        for (let i = Math.min(a, b); i <= Math.max(a, b); i += 1) next.add(files[i]!.path)
        setSelectedPaths(next)
        return
      }
    }
    if (mod.toggle) {
      const next = new Set(selectedPaths)
      if (next.has(file.path)) next.delete(file.path)
      else next.add(file.path)
      setSelectedPaths(next)
      setAnchorPath(file.path)
      return
    }
    setSelectedPaths(new Set())
    setAnchorPath(file.path)
    openCommitFile(file, mod.pin)
  }

  const onSelectFolder = (folderFiles: GitStatusFile[]) => {
    const next = new Set(selectedPaths)
    const allIn = folderFiles.every((f) => next.has(f.path))
    for (const f of folderFiles) {
      if (allIn) next.delete(f.path)
      else next.add(f.path)
    }
    setSelectedPaths(next)
  }

  const onOpenSourceFile = (file: GitStatusFile) => {
    const wp = `${detail?.workspacePrefix ?? repoId}/${file.path}`
    useUiShellStore.getState().openTool({
      kind: 'file',
      projectId,
      threadId,
      path: wp,
      workspacePath: wp
    })
    if (!pinned) onDismiss()
  }

  return {
    selectedPaths,
    selectedFileKeys,
    clearSelection: () => setSelectedPaths(new Set()),
    quoteWholeCommit,
    quoteFileAction,
    quoteFolderAction,
    onSelectFile,
    onSelectFolder,
    onOpenSourceFile
  }
}
