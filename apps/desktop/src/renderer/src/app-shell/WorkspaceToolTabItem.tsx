import { formatBrowserDisplayHost } from '@cowoo/shared'
import { FileDiff, FileText, Globe, X } from 'lucide-react'
import { Tabs } from 'radix-ui'
import { memo, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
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
    tab.kind === 'changes'
      ? s.threadsByProject[tab.projectId]?.find((thread) => thread.id === tab.threadId)?.title
      : tab.kind === 'file'
        ? (tab.displayName ?? tab.path.split(/[\\/]/).pop())
        : tab.kind === 'git-diff'
          ? tab.path.split(/[\\/]/).pop()
          : tab.title || formatBrowserDisplayHost(tab.url).host
  )
  const label =
    tab.kind === 'changes'
      ? t('diff.title')
      : (name ?? (tab.kind === 'file' || tab.kind === 'git-diff' ? tab.path : tab.url))
  const title =
    tab.kind === 'file'
      ? tab.path
      : tab.kind === 'git-diff'
        ? `${tab.repoName}/${tab.path}`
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

  return (
    <div className="group flex shrink-0 items-center rounded-md pr-0.5 text-muted-foreground has-[[data-state=active]]:bg-muted has-[[data-state=active]]:text-foreground">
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
          {tab.kind === 'file' ? (
            <FileText />
          ) : tab.kind === 'browser' ? (
            tab.faviconUrl ? (
              <img src={tab.faviconUrl} alt="" className="size-3.5 shrink-0 rounded-xs" />
            ) : (
              <Globe />
            )
          ) : (
            <FileDiff />
          )}
          <span className="truncate">
            {tab.kind === 'file' && tab.dirty ? `• ${label}` : label}
          </span>
        </Button>
      </Tabs.Trigger>
      <Button
        className="titlebar-no-drag"
        size="icon-xs"
        variant="ghost"
        aria-label={t('sidebar.closeTab', { name: title })}
        onClick={() => {
          if (tab.kind !== 'file' || !tab.dirty || window.confirm(t('files.discard')))
            useUiShellStore.getState().closeTool(id)
        }}
      >
        <X className="size-3" />
      </Button>
    </div>
  )
})
