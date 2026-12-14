import { isLocalHtmlFilePath, parseThreadLink } from '@cowoo/shared'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { defaultUrlTransform } from 'react-markdown'
import { ConversationThreadLink } from '@/components/thread/ConversationThreadLink'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useBrowserStore } from '@/state/browser-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { isDesktopHtmlBrowserAvailable } from './html-browser-labels'
import { messageLinkTarget, PLAIN_TEXT_LINK_RE } from './message-link-target'
import { useOpenHtmlInBrowser } from './use-open-html-in-browser'
import type { BrowserWorkspace } from './use-workspace-file-request'
import { WorkspaceFileLinkMenu } from './WorkspaceFileLinkMenu'

export function markdownLinkUrl(url: string, key: string) {
  return key === 'href' && messageLinkTarget(url) ? url : defaultUrlTransform(url)
}

export function WorkspaceLink({
  href,
  workspace,
  sourceFile,
  children
}: {
  href?: string
  workspace: BrowserWorkspace | null
  sourceFile?: string
  children: ReactNode
}) {
  const { t } = useTranslation()
  const openHtmlInBrowser = useOpenHtmlInBrowser()
  const target = messageLinkTarget(href ?? '', sourceFile)
  if (!target || (target.kind === 'file' && !workspace)) return <>{children}</>

  const address =
    target.kind === 'web'
      ? target.url
      : `${target.path}${target.line != null ? `:${target.line}` : `${target.search ?? ''}${target.hash ?? ''}`}`
  const isHtmlWithoutLine =
    target.kind === 'file' && target.line == null && isLocalHtmlFilePath(target.path)
  const canShiftOpenInBrowser = isHtmlWithoutLine && isDesktopHtmlBrowserAvailable()

  const open = (alternate = false) => {
    if (target.kind === 'web') {
      useBrowserStore.getState().openUrl(target.url, alternate)
      return
    }
    if (!workspace) return
    if (alternate && canShiftOpenInBrowser) {
      void openHtmlInBrowser({
        workspace,
        path: target.path,
        displayPath: address,
        search: target.search,
        hash: target.hash
      })
      return
    }
    useUiShellStore.getState().openTool({
      kind: 'file',
      ...workspace,
      path: target.path,
      ...(target.line != null ? { line: target.line } : {})
    })
  }

  const link = (
    <a
      href={href}
      className="text-brand-text underline decoration-current/50 underline-offset-2 hover:decoration-current"
      onClick={(e) => {
        e.preventDefault()
        open(e.shiftKey)
      }}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault()
          open()
        }
      }}
    >
      {children}
    </a>
  )
  const trigger = <TooltipTrigger asChild>{link}</TooltipTrigger>
  return (
    <Tooltip>
      {target.kind === 'file' && workspace ? (
        <WorkspaceFileLinkMenu path={target.path} workspace={workspace}>
          {trigger}
        </WorkspaceFileLinkMenu>
      ) : (
        trigger
      )}
      <TooltipContent className="max-w-[min(20rem,calc(100vw-1rem))] break-all">
        {canShiftOpenInBrowser ? (
          <>
            <p>{address}</p>
            <p className="mt-0.5 text-[11px] opacity-80">
              {t(
                'htmlPreview.linkTooltipHint',
                'Click to preview · Shift-click to open in browser'
              )}
            </p>
          </>
        ) : (
          address
        )}
      </TooltipContent>
    </Tooltip>
  )
}

export function linkMessageText(
  text: string,
  workspace: BrowserWorkspace | null,
  renderText: (part: string) => ReactNode,
  resolveHref: (href: string) => string = (href) => href
): ReactNode {
  const parts: ReactNode[] = []
  let end = 0
  for (const match of text.matchAll(PLAIN_TEXT_LINK_RE)) {
    const href = match[2] ?? match[3]!.replace(/[.,;!?，。；！？)]+$/, '')
    parts.push(
      renderText(text.slice(end, match.index)),
      parseThreadLink(href) ? (
        <ConversationThreadLink key={match.index} href={href}>
          {match[1]}
        </ConversationThreadLink>
      ) : (
        <WorkspaceLink key={match.index} href={resolveHref(href)} workspace={workspace}>
          {match[1] ?? href}
        </WorkspaceLink>
      )
    )
    end = match.index + (match[2] ? match[0].length : href.length)
  }
  return parts.length ? [...parts, renderText(text.slice(end))] : renderText(text)
}
