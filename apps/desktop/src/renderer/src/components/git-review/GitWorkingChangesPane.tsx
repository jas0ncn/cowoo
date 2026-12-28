import type { ThreadGitStatusResponse } from '@cowoo/shared'
import { useRef } from 'react'
import type { WorkspaceGitDiffTab } from '@/state/workspace-tool-tabs'
import type { ChangesGroupMode } from './git-agent-groups'
import { FloatingGitChangesList } from './FloatingGitChangesList'
import { GitMultiSelectDock } from './GitMultiSelectDock'
import { useChangesDragSelect } from './use-changes-drag-select'
import { useChangesScopeActions } from './use-changes-scope-actions'

export function GitWorkingChangesPane({
  projectId,
  threadId,
  directAgentId,
  status,
  loading,
  groupMode,
  treeMode,
  activeDiff,
  activeFileKey,
  pinned,
  visible,
  onDismiss,
  onSwitchToHistory
}: {
  readonly projectId: string
  readonly threadId: string
  readonly directAgentId: string | null
  readonly status: ThreadGitStatusResponse | undefined
  readonly loading: boolean
  readonly groupMode: ChangesGroupMode
  readonly treeMode: boolean
  readonly activeDiff?: WorkspaceGitDiffTab
  readonly activeFileKey: string | null
  readonly pinned: boolean
  readonly visible: boolean
  onDismiss(): void
  onSwitchToHistory(): void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const scopeActions = useChangesScopeActions({
    projectId,
    threadId,
    status,
    groupMode,
    treeMode,
    preferredAgentId: directAgentId,
    activeFileKey,
    visible
  })
  const dragSelect = useChangesDragSelect({
    scrollRef,
    selectedKeys: scopeActions.selectedKeys,
    onApplyDragRange: scopeActions.applyDragRange
  })

  return (
    <div
      ref={scrollRef}
      onPointerDown={dragSelect.onPointerDown}
      onClickCapture={dragSelect.onClickCapture}
      className="relative min-h-0 flex-1 select-none overflow-y-auto overscroll-contain px-2 py-1.5"
    >
      <FloatingGitChangesList
        projectId={projectId}
        threadId={threadId}
        preferredAgentId={directAgentId}
        status={status}
        loading={loading}
        groupMode={groupMode}
        treeMode={treeMode}
        activeDiff={activeDiff}
        pinned={pinned}
        selectedFileKeys={scopeActions.selectedKeys}
        onDismiss={onDismiss}
        onToggleMultiSelect={scopeActions.toggleMultiSelectFile}
        onToggleMultiSelectFolder={scopeActions.toggleMultiSelectFolder}
        onClearMultiSelect={scopeActions.clearMultiSelection}
        onQuoteScope={scopeActions.quoteScope}
        onAskScope={scopeActions.askScope}
        onSwitchToHistory={onSwitchToHistory}
      />
      <GitMultiSelectDock
        count={scopeActions.selectedFiles.length}
        onAsk={() => {
          void scopeActions
            .askScope(scopeActions.selectedFiles)
            .then(() => scopeActions.clearMultiSelection())
        }}
        onQuote={() => {
          void scopeActions
            .quoteScope(scopeActions.selectedFiles)
            .then(() => scopeActions.clearMultiSelection())
        }}
        onClear={() => scopeActions.clearMultiSelection()}
      />
    </div>
  )
}
