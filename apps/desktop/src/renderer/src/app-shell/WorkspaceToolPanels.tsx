import { DiscussionDetailPanel } from '@/components/thread/discussion/DiscussionDetailPanel'
import { Tabs } from 'radix-ui'
import { AgentProfileTab } from '@/components/agents/AgentProfileTab'
import { BrowserPanel } from '@/components/browser/BrowserPanel'
import { WorkspaceFilePanel } from '@/components/files/WorkspaceFilePanel'
import { GitDiffTabPanel } from '@/components/git-review/GitDiffTabPanel'
import { GitDiffDrawer } from '@/components/thread/GitDiffDrawer'
import { cn } from '@/lib/class-names'
import type { SidebarSession } from '@/state/right-sidebar-session'
import { toolTabId } from '@/state/workspace-tool-tabs'

export function WorkspaceToolPanels({
  sessions,
  scope,
  active,
  open,
  occluded
}: {
  sessions: Record<string, SidebarSession>
  scope: string
  active: string
  open: boolean
  occluded: boolean
}) {
  return Object.entries(sessions).flatMap(([owner, group]) =>
    group.toolTabs.flatMap((tab) => {
      const visible = owner === scope
      const id = toolTabId(tab)
      const selected = visible && open && active === id
      if (tab.kind === 'file' ? !selected && !tab.dirty : !visible && tab.kind !== 'agent')
        return []
      if (tab.kind === 'browser' && !selected) return []
      const panelKey = JSON.stringify([group.mountKey ?? owner, id])
      return (
        <Tabs.Content
          key={panelKey}
          value={visible ? id : panelKey}
          data-right-sidebar-panel
          forceMount
          className={cn(
            'workspace-panel min-h-0 flex-1 overflow-auto outline-none data-[state=inactive]:hidden',
            tab.kind === 'agent' && 'flex flex-col',
            tab.kind === 'discussion' && 'flex flex-col overflow-hidden'
          )}
        >
          {tab.kind === 'discussion' ? (
            <DiscussionDetailPanel tab={tab} active={selected} />
          ) : tab.kind === 'file' ? (
            <WorkspaceFilePanel tab={tab} scope={owner} />
          ) : tab.kind === 'agent' ? (
            <AgentProfileTab tab={tab} scope={owner} />
          ) : tab.kind === 'git-diff' ? (
            <GitDiffTabPanel tab={tab} active={selected} />
          ) : tab.kind === 'browser' ? (
            <BrowserPanel tab={tab} active={selected} occluded={occluded} />
          ) : (
            <GitDiffDrawer projectId={tab.projectId} threadId={tab.threadId} open={selected} />
          )}
        </Tabs.Content>
      )
    })
  )
}
