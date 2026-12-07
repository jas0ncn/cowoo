import { FileDiff } from 'lucide-react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useGitReviewStore } from '@/state/git-review-store'
import { EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import type { WorkspaceGitDiffTab } from '@/state/workspace-tool-tabs'
import { FloatingGitChangesHeader } from './FloatingGitChangesHeader'
import { FloatingGitChangesList } from './FloatingGitChangesList'
import type { ChangesGroupMode } from './git-agent-groups'
import { GitMultiSelectDock } from './GitMultiSelectDock'
import { useChangesAutoRefresh } from './use-changes-auto-refresh'
import { useChangesDragSelect } from './use-changes-drag-select'
import {
  CHANGES_DRAWER_WIDTH_KEY,
  FLOATING_CHANGES_ID,
  useChangesDrawerLayout
} from './use-changes-drawer-layout'
import { useChangesScopeActions } from './use-changes-scope-actions'

export { FLOATING_CHANGES_ID, CHANGES_DRAWER_PINNED_KEY } from './use-changes-drawer-layout'

interface FloatingGitChangesProps {
  readonly projectId: string | null
  readonly threadId: string | null
  readonly activeDiff?: WorkspaceGitDiffTab
  readonly open: boolean | null
  onOpenChange(open: boolean): void
  readonly opener: RefObject<HTMLButtonElement | null>
}

export function FloatingGitChanges({
  projectId,
  threadId,
  activeDiff,
  open,
  onOpenChange,
  opener
}: FloatingGitChangesProps) {
  const { t } = useTranslation()
  const thread = useWorkspaceStore((s) => {
    if (!projectId || !threadId) return null
    return (
      (s.threadsByProject[projectId] ?? EMPTY_THREADS).find((item) => item.id === threadId) ?? null
    )
  })
  const repos = useWorkspaceStore((s) => s.projects.find((p) => p.id === projectId)?.repos)
  const status = useGitReviewStore((s) => (threadId ? s.statusByThread[threadId] : undefined))
  const loading = useGitReviewStore((s) =>
    threadId ? s.loadingByThread[threadId] === true : false
  )
  const error = useGitReviewStore((s) => (threadId ? (s.errorByThread[threadId] ?? null) : null))

  const [groupMode, setGroupMode] = useState<ChangesGroupMode>('repo')
  const [treeMode, setTreeMode] = useState(true)
  const container = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [visited, setVisited] = useState(false)
  const visible = Boolean(projectId && threadId && open === true)
  useEffect(() => {
    if (visible) setVisited(true)
  }, [visible])

  const { canPin, effectivePinned, width, resize, togglePinned } = useChangesDrawerLayout({
    visible,
    container,
    opener,
    trigger,
    onOpenChange
  })

  const activeFileKey = activeDiff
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

  const scopeActions = useChangesScopeActions({
    projectId,
    threadId,
    status,
    groupMode,
    treeMode,
    activeFileKey,
    visible
  })
  const dragSelect = useChangesDragSelect({
    scrollRef,
    selectedKeys: scopeActions.selectedKeys,
    onApplyDragRange: scopeActions.applyDragRange
  })
  const totalFiles = status?.totalFiles ?? 0

  return (
    <div ref={container} className="titlebar-no-drag flex shrink-0 items-center">
      <Button
        disabled={!projectId || !threadId}
        ref={trigger}
        size={totalFiles > 0 ? 'xs' : 'icon-sm'}
        variant="ghost"
        title={t('diff.title', 'Changes')}
        aria-label={t('diff.title', 'Changes')}
        aria-expanded={visible}
        aria-controls={FLOATING_CHANGES_ID}
        data-active={visible}
        className="gap-1 data-[active=true]:bg-brand-soft data-[active=true]:text-brand-text"
        onClick={(event) => {
          opener.current = event.currentTarget
          onOpenChange(!visible)
        }}
      >
        <FileDiff className="size-3.5" />
        {totalFiles > 0 && (
          <span className="rounded-full bg-primary px-1.5 text-[10px] leading-4 font-semibold tabular-nums text-primary-foreground">
            {totalFiles}
          </span>
        )}
      </Button>

      {(visible || visited) && projectId && threadId && (
        <nav
          id={FLOATING_CHANGES_ID}
          inert={!visible}
          aria-hidden={!visible}
          data-pinned={effectivePinned}
          data-open={visible}
          aria-label={t('diff.title', 'Changes')}
          onFocusCapture={onDrawerFocusCapture}
          onBlurCapture={onDrawerBlurCapture}
          onPointerDownCapture={onDrawerPointerDownCapture}
          className="workspace-changes-drawer absolute top-10 left-2 bottom-2 z-30 flex flex-col rounded-lg border border-border bg-background shadow-lg"
        >
          <FloatingGitChangesHeader
            hasStatus={Boolean(status)}
            totalFiles={totalFiles}
            repoCount={status?.repos.length ?? 0}
            groupMode={groupMode}
            treeMode={treeMode}
            loading={loading}
            pinned={effectivePinned}
            canPin={canPin}
            onChangeGroupMode={setGroupMode}
            onToggleTreeMode={() => setTreeMode((prev) => !prev)}
            onRefresh={() =>
              void useGitReviewStore.getState().refreshStatus(threadId, { force: true })
            }
            onTogglePin={togglePinned}
          />

          {error && (
            <div className="shrink-0 border-b border-border bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive">
              {error}
            </div>
          )}

          <div
            ref={scrollRef}
            onPointerDown={dragSelect.onPointerDown}
            onClickCapture={dragSelect.onClickCapture}
            className="relative min-h-0 flex-1 select-none overflow-y-auto overscroll-contain px-1.5 py-1"
          >
            <FloatingGitChangesList
              projectId={projectId}
              threadId={threadId}
              status={status}
              loading={loading}
              groupMode={groupMode}
              treeMode={treeMode}
              activeDiff={activeDiff}
              pinned={effectivePinned}
              selectedFileKeys={scopeActions.selectedKeys}
              onDismiss={() => onOpenChange(false)}
              onToggleMultiSelect={scopeActions.toggleMultiSelectFile}
              onToggleMultiSelectFolder={scopeActions.toggleMultiSelectFolder}
              onClearMultiSelect={scopeActions.clearMultiSelection}
              onQuoteScope={scopeActions.quoteScope}
              onAskScope={scopeActions.askScope}
            />
            <GitMultiSelectDock
              count={scopeActions.selectedFiles.length}
              onAsk={() =>
                void scopeActions
                  .askScope(scopeActions.selectedFiles)
                  .then(() => scopeActions.clearMultiSelection())
              }
              onQuote={() =>
                void scopeActions
                  .quoteScope(scopeActions.selectedFiles)
                  .then(() => scopeActions.clearMultiSelection())
              }
              onClear={() => scopeActions.clearMultiSelection()}
            />
          </div>

          <div
            role="separator"
            aria-label={t('diff.resizeDrawer', 'Resize changes panel')}
            aria-orientation="vertical"
            aria-valuemin={210}
            aria-valuenow={width}
            tabIndex={0}
            className="absolute inset-y-0 right-0 w-1.5 touch-none cursor-col-resize outline-none hover:bg-brand-soft"
            onPointerDown={(e) => {
              e.preventDefault()
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                resize(e.clientX - e.currentTarget.parentElement!.getBoundingClientRect().left)
              }
            }}
            onLostPointerCapture={() =>
              localStorage.setItem(CHANGES_DRAWER_WIDTH_KEY, String(width))
            }
            onBlur={() => localStorage.setItem(CHANGES_DRAWER_WIDTH_KEY, String(width))}
          />
        </nav>
      )}
    </div>
  )
}
