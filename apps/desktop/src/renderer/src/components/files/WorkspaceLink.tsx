import { parseThreadLink } from '@cowoo/shared'
import type { ReactNode } from 'react'
import { defaultUrlTransform } from 'react-markdown'
import { ConversationThreadLink } from '@/components/thread/ConversationThreadLink'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useBrowserStore } from '@/state/browser-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { messageLinkTarget, PLAIN_TEXT_LINK_RE } from './message-link-target'
import type { BrowserWorkspace } from './use-workspace-file-request'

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
  workspace: BrowserWorkspace
  sourceFile?: string
  children: ReactNode
}) {
  const target = messageLinkTarget(href ?? '', sourceFile)
  if (!target) return <>{children}</>
  const open = (alternate = false) => {
    if (target.kind === 'web') useBrowserStore.getState().openUrl(target.url, alternate)
    else useUiShellStore.getState().openTool({ ...workspace, ...target })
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
  const address =
    target.kind === 'web'
      ? target.url
      : `${target.path}${target.line != null ? `:${target.line}` : ''}`
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent className="max-w-[min(20rem,calc(100vw-1rem))] break-all">
        {address}
      </TooltipContent>
    </Tooltip>
  )
}

export function linkMessageText(
  text: string,
  workspace: BrowserWorkspace,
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
