import { FloatingArtifactsDrawer } from '@/components/artifacts/FloatingArtifactsDrawer'
import type { RefObject } from 'react'
import { FloatingFileTree } from '@/components/files/FloatingFileTree'
import { FloatingGitChanges } from '@/components/git-review/FloatingGitChanges'
import type { WorkspaceToolTab } from '@/state/workspace-tool-tabs'

interface WorkspaceSidebarDrawersProps {
  readonly scope: string
  readonly projectId: string | null
  readonly threadId: string | null
  readonly directAgentId: string | null
  readonly activeTab: WorkspaceToolTab | undefined
  readonly artifactsOpen: boolean
  readonly artifactsPending: boolean
  readonly hasGit: boolean
  readonly changesOpen: boolean
  readonly fileTreeOpen: boolean
  onChangesChange(open: boolean): void
  onFilesChange(open: boolean): void
  readonly changesOpener: RefObject<HTMLButtonElement | null>
  readonly fileTreeOpener: RefObject<HTMLButtonElement | null>
}

export function WorkspaceSidebarDrawers({
  scope,
  projectId,
  threadId,
  directAgentId,
  activeTab,
  artifactsOpen,
  artifactsPending,
  hasGit,
  changesOpen,
  fileTreeOpen,
  onChangesChange,
  onFilesChange,
  changesOpener,
  fileTreeOpener
}: WorkspaceSidebarDrawersProps) {
  // Agent profiles are a full-height settings page; thread drawers would cover or push them.
  if (activeTab?.kind === 'agent') return null
  return (
    <>
      {(threadId || directAgentId) && (
        <FloatingArtifactsDrawer
          key={`artifacts:${scope}`}
          projectId={projectId}
          threadId={threadId}
          open={artifactsOpen}
          pendingDirect={artifactsPending}
          activePath={
            activeTab?.kind === 'file' ? (activeTab.workspacePath ?? activeTab.path) : undefined
          }
        />
      )}
      {hasGit && (
        <FloatingGitChanges
          key={`git:${scope}`}
          projectId={projectId}
          threadId={threadId}
          directAgentId={directAgentId}
          activeDiff={activeTab?.kind === 'git-diff' ? activeTab : undefined}
          open={changesOpen}
          onOpenChange={onChangesChange}
          opener={changesOpener}
        />
      )}
      <FloatingFileTree
        key={`files:${scope}`}
        projectId={projectId}
        threadId={threadId}
        file={activeTab?.kind === 'file' ? activeTab : undefined}
        open={fileTreeOpen}
        onOpenChange={onFilesChange}
        opener={fileTreeOpener}
      />
    </>
  )
}
