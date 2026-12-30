import { formatBrowserDisplayHost } from '@cowoo/shared'
import { useThreadDiscussionsStore } from '@/state/thread-discussions-store'
import { MessagesSquare, FileDiff, FileText, Globe, Settings2, X } from 'lucide-react'
import { Tabs } from 'radix-ui'
import { memo, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { closeWorkspaceToolTab, formatCloseTabShortcut } from './close-workspace-tool-tab'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { toolTabId, type WorkspaceToolTab } from '@/state/workspace-tool-tabs'

export const WorkspaceToolTabItem = memo(function WorkspaceToolTabItem({
  tab,
  active
}: {
  tab: WorkspaceToolTab
  active: boolean
}) {
  const { t } = useTranslation()
  const name = useWorkspaceStore((s) =>
    tab.kind === 'agent'
      ? s.agentsByProject[tab.projectId]?.find((agent) => agent.id === tab.agentId)?.name
      : tab.kind === 'changes'
        ? s.threadsByProject[tab.projectId]?.find((thread) => thread.id === tab.threadId)?.title
        : undefined
  )
  const discussion = useThreadDiscussionsStore((s) =>
    tab.kind === 'discussion'
      ? s.discussionsByThread[tab.threadId]?.find((d) => d.id === tab.discussionId)
      : undefined
  )
  const live = discussion && discussion.status !== 'closed'
  const label =
    tab.kind === 'discussion'
      ? (discussion?.topic ?? tab.topic ?? t('discussion.title'))
      : tab.kind === 'agent'
        ? (name ?? t('agent.configure'))
        : tab.kind === 'changes'
          ? t('diff.title', 'Git Changes')
          : tab.kind === 'browser'
            ? tab.title || formatBrowserDisplayHost(tab.url).host
            : ((tab.kind === 'file' ? tab.displayName : undefined) ??
              tab.path.split(/[\\/]/).pop() ??
              tab.path)
  const title =
    tab.kind === 'file'
      ? tab.path
      : tab.kind === 'git-diff'
        ? tab.commitShortSha
          ? `${tab.repoName}@${tab.commitShortSha}/${tab.path}`
          : `${tab.repoName}/${tab.path}`
        : tab.kind === 'browser'
          ? tab.url
          : tab.kind === 'changes' && name
            ? `${label} · ${name}`
            : label
  const id = toolTabId(tab)
  const preview = (tab.kind === 'file' || tab.kind === 'git-diff') && !tab.pinned
  const pin = () => {
    if (tab.kind === 'file') useUiShellStore.getState().updateFileTab(id, { pinned: true })
    else if (tab.kind === 'git-diff') useUiShellStore.getState().pinGitDiffTab(id)
  }
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  const closeShortcut = formatCloseTabShortcut()
  const closeLabel = active
    ? t('sidebar.closeTabWithShortcut', { name: title, shortcut: closeShortcut })
    : t('sidebar.closeTab', { name: title })

  return (
    <div className="group flex shrink-0 items-center rounded-md pr-0.5 text-muted-foreground has-[[data-state=active]]:bg-card has-[[data-state=active]]:shadow-xs has-[[data-state=active]]:text-foreground">
      <Tabs.Trigger asChild value={id}>
        <Button
          ref={ref}
          variant="ghost"
          size="sm"
          title={title}
          onDoubleClick={preview ? pin : undefined}
          onKeyDown={(e) => {
            if (preview && e.key === 'Enter') pin()
          }}
          className={`max-w-36 gap-1.5 px-2 focus-visible:ring-0 ${preview ? 'italic [app-region:no-drag]' : '[app-region:drag] data-[state=inactive]:[app-region:no-drag]'}`}
        >
          {tab.kind === 'discussion' ? (
            <>
              <MessagesSquare className={live ? 'text-brand-text' : ''} />
              {live && <span className="size-1.5 shrink-0 rounded-full bg-brand" />}
            </>
          ) : tab.kind === 'file' ? (
            <FileText />
          ) : tab.kind === 'browser' ? (
            tab.faviconUrl ? (
              <img src={tab.faviconUrl} alt="" className="size-3.5 shrink-0 rounded-xs" />
            ) : (
              <Globe />
            )
          ) : tab.kind === 'agent' ? (
            <Settings2 />
          ) : (
            <FileDiff />
          )}
          <span className="truncate">
            {(tab.kind === 'file' || tab.kind === 'agent') && tab.dirty ? `• ${label}` : label}
          </span>
          {tab.kind === 'git-diff' && tab.commitShortSha && (
            <span className="shrink-0 rounded bg-brand-soft px-1 py-px font-mono text-[9.5px] font-medium text-brand-text">
              {tab.commitShortSha}
            </span>
          )}
        </Button>
      </Tabs.Trigger>
      <Button
        className="titlebar-no-drag"
        size="icon-xs"
        variant="ghost"
        title={closeLabel}
        aria-label={closeLabel}
        aria-keyshortcuts={active ? (closeShortcut === '⌘W' ? 'Meta+W' : 'Control+W') : undefined}
        disabled={tab.kind === 'agent' && tab.busy}
        onClick={() => {
          closeWorkspaceToolTab(tab, { translate: (key) => t(key) })
        }}
      >
        <X className="size-3" />
      </Button>
    </div>
  )
})
