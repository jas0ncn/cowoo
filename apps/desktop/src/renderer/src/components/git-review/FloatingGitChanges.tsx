import { useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkspaceDrawerResizeHandle } from '@/components/ui/workspace-drawer-resize-handle'
import { useGitCommitsStore } from '@/state/git-commits-store'
import { useGitReviewStore } from '@/state/git-review-store'
import { EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import type { WorkspaceGitDiffTab } from '@/state/workspace-tool-tabs'
import { FloatingGitChangesHeader, type GitChangesTopMode } from './FloatingGitChangesHeader'
import { FloatingGitChangesTrigger } from './FloatingGitChangesTrigger'
import { GitHistoryPanel, type GitHistorySubView } from './GitHistoryPanel'
import { GitWorkingChangesPane } from './GitWorkingChangesPane'
import { useChangesAutoRefresh } from './use-changes-auto-refresh'
import { FLOATING_CHANGES_ID, useChangesDrawerLayout } from './use-changes-drawer-layout'
import { useChangesGroupMode } from './use-changes-group-mode'

export { FLOATING_CHANGES_ID, CHANGES_DRAWER_PINNED_KEY } from './use-changes-drawer-layout'

interface FloatingGitChangesProps {
  readonly projectId: string | null
  readonly threadId: string | null
  readonly directAgentId?: string | null
  readonly activeDiff?: WorkspaceGitDiffTab
  readonly open: boolean | null
  onOpenChange(open: boolean): void
  readonly opener: RefObject<HTMLButtonElement | null>
}

export function FloatingGitChanges({
  projectId,
  threadId,
  directAgentId = null,
  activeDiff,
  open,
  onOpenChange,
  opener
}: FloatingGitChangesProps) {
  const { t } = useTranslation()
  const thread = useWorkspaceStore((s) =>
    projectId && threadId
      ? ((s.threadsByProject[projectId] ?? EMPTY_THREADS).find((item) => item.id === threadId) ??
        null)
      : null
  )
  const repos = useWorkspaceStore((s) => s.projects.find((p) => p.id === projectId)?.repos)
  const status = useGitReviewStore((s) => (threadId ? s.statusByThread[threadId] : undefined))
  const loading = useGitReviewStore((s) =>
    threadId ? s.loadingByThread[threadId] === true : false
  )
  const error = useGitReviewStore((s) => (threadId ? (s.errorByThread[threadId] ?? null) : null))

  const [topMode, setTopMode] = useState<GitChangesTopMode>('working')
  const [historySubView, setHistorySubView] = useState<GitHistorySubView>('commits')
  const [commitSearchOpen, setCommitSearchOpen] = useState(false)
  const [historyRefreshSeq, setHistoryRefreshSeq] = useState(0)
  const [treeMode, setTreeMode] = useState(true)
  const container = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [visited, setVisited] = useState(false)
  const visible = Boolean(projectId && threadId && open === true)
  const [groupMode, setGroupMode] = useChangesGroupMode({
    threadId,
    directAgentId,
    status,
    loading,
    visible
  })
  useEffect(() => {
    if (visible) setVisited(true)
  }, [visible])
  useEffect(() => {
    setTopMode('working')
    setCommitSearchOpen(false)
  }, [threadId])

  const { canPin, effectivePinned, width, resize, togglePinned } = useChangesDrawerLayout({
    visible,
    container,
    opener,
    trigger,
    onOpenChange
  })

  const activeFileKey =
    activeDiff && !activeDiff.commitSha
      ? `${activeDiff.repoId}:${activeDiff.section}:${activeDiff.path}`
      : null

  const { onDrawerFocusCapture, onDrawerBlurCapture, onDrawerPointerDownCapture } =
    useChangesAutoRefresh({
      threadId,
      visible,
      context: JSON.stringify([
        projectId,
        thread?.status,
        thread?.workspaceMode,
        thread?.workspaceMode === 'worktree' ? thread.worktrees : repos
      ]),
      activeDiffKey: activeFileKey
    })

  const totalFiles = status?.totalFiles ?? 0

  const handleRefresh = () => {
    if (!threadId) return
    void useGitReviewStore.getState().refreshStatus(threadId, { force: true })
    if (topMode !== 'history') return
    useGitCommitsStore.getState().invalidateThread(threadId)
    void useGitCommitsStore.getState().fetchRepoActivity(threadId, true)
    setHistoryRefreshSeq((n) => n + 1)
  }

  return (
    <div ref={container} className="titlebar-no-drag flex shrink-0 items-center">
      <FloatingGitChangesTrigger
        projectId={projectId}
        threadId={threadId}
        directAgentId={directAgentId}
        totalFiles={totalFiles}
        visible={visible}
        triggerRef={trigger}
        onToggle={(button) => {
          opener.current = button
          onOpenChange(!visible)
        }}
      />

      {(visible || visited) && projectId && threadId && (
        <nav
          id={FLOATING_CHANGES_ID}
          inert={!visible}
          aria-hidden={!visible}
          data-pinned={effectivePinned}
          data-open={visible}
          aria-label={t('diff.title', 'Git Changes')}
          onFocusCapture={onDrawerFocusCapture}
          onBlurCapture={onDrawerBlurCapture}
          onPointerDownCapture={onDrawerPointerDownCapture}
          className="workspace-changes-drawer titlebar-no-drag absolute top-10 bottom-2 left-2 z-30 flex flex-col rounded-lg border border-border bg-background shadow-floating"
        >
          <FloatingGitChangesHeader
            hasStatus={Boolean(status)}
            totalFiles={totalFiles}
            totalRepos={status?.repos.length ?? 0}
            topMode={topMode}
            historySubView={historySubView}
            commitSearchOpen={commitSearchOpen}
            groupMode={groupMode}
            treeMode={treeMode}
            loading={loading}
            pinned={effectivePinned}
            canPin={canPin}
            onChangeTopMode={setTopMode}
            onToggleCommitSearch={() => setCommitSearchOpen((prev) => !prev)}
            onChangeGroupMode={setGroupMode}
            onToggleTreeMode={() => setTreeMode((prev) => !prev)}
            onRefresh={handleRefresh}
            onTogglePin={togglePinned}
          />

          {error && topMode === 'working' && (
            <div className="shrink-0 border-b border-border bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive">
              {error}
            </div>
          )}

          {topMode === 'history' ? (
            <GitHistoryPanel
              projectId={projectId}
              threadId={threadId}
              repos={status?.repos ?? []}
              treeMode={treeMode}
              pinned={effectivePinned}
              activeDiff={activeDiff}
              searchOpen={commitSearchOpen}
              refreshSeq={historyRefreshSeq}
              onSubViewChange={setHistorySubView}
              onDismiss={() => onOpenChange(false)}
            />
          ) : (
            <GitWorkingChangesPane
              projectId={projectId}
              threadId={threadId}
              directAgentId={directAgentId}
              status={status}
              loading={loading}
              groupMode={groupMode}
              treeMode={treeMode}
              activeDiff={activeDiff}
              activeFileKey={activeFileKey}
              pinned={effectivePinned}
              visible={visible}
              onDismiss={() => onOpenChange(false)}
              onSwitchToHistory={() => setTopMode('history')}
            />
          )}

          <WorkspaceDrawerResizeHandle
            width={width}
            resize={resize}
            label={t('diff.resizeDrawer', 'Resize changes panel')}
          />
        </nav>
      )}
    </div>
  )
}
