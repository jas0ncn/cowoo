import {
  formatSessionRefKey,
  mentionToken,
  sessionSourceToGroup,
  type ExternalSessionSourceKind
} from '@cowoo/shared'
import { Check, ChevronRight, Copy, Lock, PanelLeft, PanelRightOpen, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useRightSidebarVisible, useUiShellStore } from '@/state/ui-shell-store'
import { SessionSourceIcon, sessionGroupLabel } from './SessionSourceIcon'

export function ExternalSessionHeader({
  source,
  title,
  cwd,
  loading,
  disabled,
  onSync
}: {
  readonly source: ExternalSessionSourceKind
  readonly title: string
  readonly cwd: string | null
  readonly loading: boolean
  readonly disabled: boolean
  readonly onSync: () => void
}) {
  const { t } = useTranslation()
  const sidebarOpen = useUiShellStore((s) => s.sidebarOpen)
  const setSidebarOpen = useUiShellStore((s) => s.setSidebarOpen)
  const rightOpen = useRightSidebarVisible()
  const toggleRight = useUiShellStore((s) => s.toggleRightSidebar)
  const rightLabel = t(rightOpen ? 'sidebar.collapseRight' : 'sidebar.expandRight')
  const sourceLabel = sessionGroupLabel(sessionSourceToGroup(source))

  return (
    <header className="titlebar-drag flex shrink-0 items-center justify-between gap-2 border-b border-border px-3">
      <div className="flex min-w-0 items-center gap-2">
        {!sidebarOpen && (
          <>
            <div className="traffic-light-pad" />
            <span className="titlebar-no-drag text-[13px] font-semibold tracking-tight text-foreground">
              {t('app.name', 'Cowoo')}
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setSidebarOpen(true)}
                  className="titlebar-no-drag"
                >
                  <PanelLeft className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t('sidebar.expand', 'Expand Sidebar')}</TooltipContent>
            </Tooltip>
            <Separator orientation="vertical" className="h-3.5" />
          </>
        )}

        <div className="flex min-w-0 items-center gap-1.5 text-[13px]" title={cwd ?? title}>
          <SessionSourceIcon source={source} className="size-3.5 shrink-0" />
          <span className="shrink-0 font-medium text-foreground">{sourceLabel}</span>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-muted-foreground">{title}</span>
        </div>
      </div>

      <div className="titlebar-no-drag flex shrink-0 items-center gap-1 whitespace-nowrap">
        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          <Lock className="size-3" />
          {t('externalSessions.readOnlyLiveBadge', 'Read-only · Live')}
        </span>
        <Button type="button" variant="ghost" size="xs" disabled={disabled} onClick={onSync}>
          <RefreshCw className={`size-3 ${loading ? 'animate-spin' : ''}`} />
          <span>{t('externalSessions.syncNow', 'Sync')}</span>
        </Button>
        {!rightOpen && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-controls="workspace-right-sidebar"
            aria-expanded={rightOpen}
            aria-label={rightLabel}
            title={rightLabel}
            onClick={toggleRight}
          >
            <PanelRightOpen />
          </Button>
        )}
      </div>
    </header>
  )
}

export function ExternalSessionFooter({
  source,
  sessionId,
  title
}: {
  readonly source: ExternalSessionSourceKind
  readonly sessionId: string
  readonly title: string
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const sourceLabel = sessionGroupLabel(sessionSourceToGroup(source))

  const handleCopyMention = () => {
    const token = mentionToken({
      kind: 'session',
      path: formatSessionRefKey({ source, sessionId }),
      name: title,
      source
    })
    void navigator.clipboard.writeText(`${token} `).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    })
  }

  return (
    <footer className="shrink-0 pb-5 pt-2">
      <div className="thread-content-column">
        <div className="flex items-center justify-between gap-3 rounded-[22px] border border-border/65 bg-card/70 px-4 py-3 text-xs text-muted-foreground shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
          <span className="inline-flex min-w-0 items-center gap-2">
            <Lock className="size-3.5 shrink-0" />
            <span className="truncate">
              {t(
                'externalSessions.readOnlyFooter',
                '{{source}} session is live read-only and cannot receive messages here. Reference it with @ in any task thread.',
                { source: sourceLabel }
              )}
            </span>
          </span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="shrink-0"
            onClick={handleCopyMention}
          >
            {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
            {copied
              ? t('externalSessions.copiedMention', 'Copied')
              : t('externalSessions.copyMention', 'Copy @ mention')}
          </Button>
        </div>
      </div>
    </footer>
  )
}
