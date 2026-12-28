import { Loader2 } from 'lucide-react'
import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useGitReviewAskStore } from '@/state/git-review-ask-store'
import { useGitReviewStore } from '@/state/git-review-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import type { WorkspaceGitDiffTab } from '@/state/workspace-tool-tabs'
import { parseUnifiedPatch } from './diff-patch-parser'
import { dispatchDiffQuoteToComposer, resolveTabFileQuoteContext } from './diff-selection-dispatch'
import { GitDiffCodeView } from './GitDiffCodeView'
import { GitDiffToolbar } from './GitDiffToolbar'
import { useGitDiffTabData } from './use-git-diff-tab-data'

export const GitDiffTabPanel = memo(function GitDiffTabPanel({
  tab,
  active
}: {
  readonly tab: WorkspaceGitDiffTab
  readonly active: boolean
}) {
  const { t } = useTranslation()
  const pendingAsk = useGitReviewAskStore((s) => s.pendingAsk)
  const { status, diff, loading, error, fileCount, currentIdx, navigateFile } = useGitDiffTabData(
    tab,
    active
  )
  const [viewMode, setViewMode] = useState<'inline' | 'split'>('inline')
  const [hunkIndex, setHunkIndex] = useState(0)
  const hunkRefs = useRef<(HTMLDivElement | null)[]>([])
  const hunks = useMemo(() => parseUnifiedPatch(diff?.patch ?? ''), [diff?.patch])

  const jumpHunk = (delta: -1 | 1) => {
    if (hunks.length === 0) return
    const nextIdx = (hunkIndex + delta + hunks.length) % hunks.length
    setHunkIndex(nextIdx)
    hunkRefs.current[nextIdx]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }

  const openSource = (line?: number) => {
    if (diff && !diff.currentFileExists) return
    const filePath = diff?.workspaceFilePath ?? `${tab.repoId}/${tab.path}`
    useUiShellStore.getState().openTool({
      kind: 'file',
      projectId: tab.projectId,
      threadId: tab.threadId,
      path: filePath,
      workspacePath: filePath,
      ...(line != null && { line })
    })
  }

  const handleQuoteFile = useCallback(() => {
    const { routingOptions, quote } = resolveTabFileQuoteContext(tab, status?.repos, diff)
    const primary = routingOptions[0]
    if (!primary) return
    const target = dispatchDiffQuoteToComposer(tab.projectId, primary, quote)
    if (target) useGitReviewAskStore.getState().showAddedToast(target)
  }, [tab, status?.repos, diff])

  const handleAskFile = useCallback(() => {
    const { routingOptions, quote } = resolveTabFileQuoteContext(tab, status?.repos, diff)
    if (routingOptions.length === 0) return
    useGitReviewAskStore.getState().openScopeAsk({
      projectId: tab.projectId,
      threadId: tab.threadId,
      quotes: [quote],
      routingOptions
    })
  }, [tab, status?.repos, diff])

  const askingThisFile = Boolean(
    pendingAsk &&
    pendingAsk.quotes.length === 1 &&
    pendingAsk.quotes[0]?.scope === 'file' &&
    pendingAsk.quotes[0]?.repoId === tab.repoId &&
    pendingAsk.quotes[0]?.path === tab.path &&
    (pendingAsk.quotes[0]?.commitSha ?? '') === (tab.commitSha ?? '')
  )

  const commitShortSha = tab.commitShortSha ?? diff?.commitShortSha
  const commitSubject = tab.commitSubject ?? diff?.commitSubject

  return (
    <section
      className="flex h-full min-w-0 flex-col bg-background"
      onPointerDownCapture={(event) => {
        if (tab.commitSha) return
        const activeEl = document.activeElement
        if (!activeEl || !event.currentTarget.contains(activeEl)) {
          void useGitReviewStore.getState().refreshStatus(tab.threadId, { minIntervalMs: 800 })
        }
      }}
    >
      <GitDiffToolbar
        repoName={tab.repoName}
        path={tab.path}
        section={tab.section}
        diff={diff}
        commitShortSha={commitShortSha}
        commitSubject={commitSubject}
        commitAuthorName={diff?.commitAuthorName}
        fileCount={fileCount}
        currentIdx={currentIdx}
        hunkCount={hunks.length}
        viewMode={viewMode}
        askingFile={askingThisFile}
        onNavigateFile={navigateFile}
        onJumpHunk={jumpHunk}
        onToggleViewMode={() => setViewMode((m) => (m === 'inline' ? 'split' : 'inline'))}
        onOpenSource={() => openSource()}
        onQuoteFile={handleQuoteFile}
        onAskFile={handleAskFile}
      />

      {error && (
        <div className="shrink-0 border-b border-border bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          {error}
        </div>
      )}

      {diff?.truncated && (
        <div className="shrink-0 border-b border-border bg-amber-500/10 px-3 py-1 text-[11px] text-amber-700 dark:text-amber-300">
          {t('diff.truncatedNotice', 'Large diff truncated for responsiveness.')}
        </div>
      )}

      {loading && !diff ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          <span>{t('diff.loading', 'Scanning repositories...')}</span>
        </div>
      ) : diff?.isBinary ? (
        <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
          {t('diff.binaryNotice', 'Binary file cannot be rendered as a text diff.')}
        </div>
      ) : hunks.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
          {t('diff.emptyPatch', 'No textual diff available for this file.')}
        </div>
      ) : (
        <GitDiffCodeView
          active={active}
          projectId={tab.projectId}
          threadId={tab.threadId}
          repoId={tab.repoId}
          repoName={tab.repoName}
          path={tab.path}
          section={tab.section}
          commitSha={tab.commitSha}
          commitShortSha={commitShortSha}
          commitSubject={commitSubject}
          hunks={hunks}
          lineAttributions={diff?.lineAttributions}
          mode={viewMode}
          hunkRefs={hunkRefs}
          onJumpToLine={(line) => openSource(line)}
          onQuoteFile={handleQuoteFile}
          onAskFile={handleAskFile}
        />
      )}
    </section>
  )
})
