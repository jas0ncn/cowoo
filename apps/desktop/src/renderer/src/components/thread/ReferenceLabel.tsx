import {
  displayWorkspacePath,
  isLocalHtmlFilePath,
  mentionName,
  type WorkspaceMention
} from '@cowoo/shared'
import { FileCode2, Folder, Globe, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { isDesktopHtmlBrowserAvailable } from '@/components/files/html-browser-labels'
import { useOpenHtmlInBrowser } from '@/components/files/use-open-html-in-browser'
import type { BrowserWorkspace } from '@/components/files/use-workspace-file-request'
import { useSingleMountName } from '@/components/files/workspace-display-path'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useSidebarKey } from '@/state/sidebar-context'
import { useUiShellStore } from '@/state/ui-shell-store'
import { toolTabId } from '@/state/workspace-tool-tabs'
import { SessionReferenceChip } from './SessionReferenceChip'

const mentionIcons = {
  file: { icon: FileCode2, tone: 'text-brand-text' },
  folder: { icon: Folder, tone: 'text-status-working' },
  skill: { icon: Sparkles, tone: 'text-status-ready' },
  browser: { icon: Globe, tone: 'text-sky-500' }
} as const

export function MentionIcon({
  kind,
  className
}: {
  kind: Exclude<WorkspaceMention['kind'], 'session'>
  className: string
}) {
  const { icon: Icon, tone } = mentionIcons[kind]
  return <Icon aria-hidden className={`${className} ${tone}`} />
}

export function ReferenceLabel({
  mention,
  workspace
}: {
  mention: WorkspaceMention
  workspace: BrowserWorkspace
}) {
  const { t } = useTranslation()
  const openHtmlInBrowser = useOpenHtmlInBrowser()
  const mount = useSingleMountName(workspace)
  const scope = useSidebarKey()
  const matchedBrowserTab = useUiShellStore((s) =>
    mention.kind === 'browser'
      ? s.sessions[scope]?.toolTabs.find(
          (tab) =>
            tab.kind === 'browser' &&
            ((mention.tabId && tab.tabId === mention.tabId) || tab.url === mention.path)
        )
      : undefined
  )
  const label = mentionName(mention)

  if (mention.kind === 'session') {
    return <SessionReferenceChip mention={mention} label={label} workspace={workspace} />
  }

  const faviconUrl =
    mention.kind === 'browser'
      ? ((matchedBrowserTab?.kind === 'browser' ? matchedBrowserTab.faviconUrl : null) ??
        mention.faviconUrl ??
        null)
      : null
  const title =
    mention.kind === 'skill'
      ? mention.description || label
      : mention.kind === 'browser'
        ? `${label} — ${mention.path}`
        : displayWorkspacePath(mention.path, mount)
  const className =
    'inline-flex max-w-full items-baseline gap-1 align-baseline font-medium text-brand-text'
  const body = (
    <>
      {faviconUrl ? (
        <img src={faviconUrl} alt="" className="size-[1em] shrink-0 self-center rounded-xs" />
      ) : (
        <MentionIcon kind={mention.kind} className="size-[1em] shrink-0 self-center" />
      )}
      {mention.kind === 'browser' ? (
        <span className="max-w-44 truncate align-bottom">{label}</span>
      ) : (
        label
      )}
    </>
  )

  if (mention.kind === 'file') {
    const canShiftOpenInBrowser =
      isLocalHtmlFilePath(mention.path) && isDesktopHtmlBrowserAvailable()
    const button = (
      <button
        type="button"
        title={canShiftOpenInBrowser ? undefined : title}
        className={className}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          if (e.shiftKey && canShiftOpenInBrowser) {
            void openHtmlInBrowser({
              workspace,
              path: mention.path,
              displayPath: title
            })
            return
          }
          useUiShellStore.getState().openTool({ kind: 'file', ...workspace, path: mention.path })
        }}
      >
        {body}
      </button>
    )
    if (!canShiftOpenInBrowser) return button
    return (
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent className="max-w-[min(20rem,calc(100vw-1rem))] break-all">
          <p>{title}</p>
          <p className="mt-0.5 text-[11px] opacity-80">
            {t('htmlPreview.linkTooltipHint', 'Click to preview · Shift-click to open in browser')}
          </p>
        </TooltipContent>
      </Tooltip>
    )
  }

  if (mention.kind === 'browser') {
    return (
      <button
        type="button"
        title={title}
        className={className}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const shell = useUiShellStore.getState()
          if (matchedBrowserTab) {
            shell.selectToolTab(toolTabId(matchedBrowserTab))
            if (!shell.rightSidebarOpen) shell.toggleRightSidebar()
          } else {
            shell.openBrowserTab(mention.path)
          }
        }}
      >
        {body}
      </button>
    )
  }

  return (
    <span title={title} className={className}>
      {body}
    </span>
  )
}
