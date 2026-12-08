import type { ExternalSessionSourceKind, SessionSummary } from '@cowoo/shared'
import { memo, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  formatRelativeSessionTime,
  sessionGroupLabel,
  SessionSourceIcon
} from '@/components/thread/SessionSourceIcon'
import { cn } from '@/lib/class-names'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { beginSessionPointerDrag } from '@/state/session-drag-data'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ExternalGroupTierIcon } from './ExternalGroupTierIcon'

interface SidebarExternalSessionItemProps {
  readonly session: SessionSummary
  readonly active: boolean
  readonly compact?: boolean
  readonly showProjectSubtitle?: boolean
  readonly autoScrollActive?: boolean
}

export const SidebarExternalSessionItem = memo(function SidebarExternalSessionItem({
  session,
  active,
  compact = false,
  showProjectSubtitle = false,
  autoScrollActive = false
}: SidebarExternalSessionItemProps) {
  const { t } = useTranslation()
  const rowRef = useRef<HTMLLIElement>(null)
  const draggingRef = useRef(false)
  const source = session.source as ExternalSessionSourceKind
  const updatedLabel = session.updatedAt ? new Date(session.updatedAt).toLocaleString() : ''
  const relativeTime = formatRelativeSessionTime(session.updatedAt)
  const badge = session.projectGroup
  const groupLabel =
    badge?.kind === 'ungrouped'
      ? t('externalSessions.ungrouped', 'Ungrouped')
      : badge?.label
  const subtitle =
    badge && groupLabel
      ? badge.disambiguator
        ? `${badge.disambiguator}/${groupLabel}`
        : groupLabel
      : null
  const tooltip = [
    session.title,
    `${sessionGroupLabel(session.group)} · ${session.sessionId}`,
    subtitle,
    session.cwd,
    updatedLabel
  ]
    .filter(Boolean)
    .join('\n')

  useEffect(() => {
    if (!autoScrollActive || !active) return
    rowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [autoScrollActive, active, session.sessionKey])

  return (
    <li ref={rowRef}>
      <button
        type="button"
        title={tooltip}
        onPointerDown={(event) => {
          beginSessionPointerDrag(
            event,
            { source, sessionId: session.sessionId, title: session.title },
            (dragging) => {
              draggingRef.current = dragging
            }
          )
        }}
        onClick={() => {
          if (draggingRef.current) return
          const daemon = useWorkspaceStore.getState().daemon
          if (!daemon) return
          void useExternalSessionsStore.getState().openExternalSession(daemon, {
            source,
            sessionId: session.sessionId,
            title: session.title
          })
        }}
        className={cn(
          'flex w-full gap-2 rounded-lg px-2 text-left text-[13px] transition',
          compact ? 'min-h-7 items-center py-1' : 'min-h-8 items-center py-1.5',
          showProjectSubtitle && !compact && 'items-start',
          active
            ? 'bg-brand-soft font-semibold text-brand-text'
            : 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-foreground'
        )}
      >
        <SessionSourceIcon source={source} className="mt-0.5 size-3.5 shrink-0" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{session.title}</span>
            {relativeTime && (
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/80">
                {relativeTime}
              </span>
            )}
          </span>
          {showProjectSubtitle && !compact && badge && subtitle && (
            <span
              className={cn(
                'flex min-w-0 items-center gap-1 leading-4',
                active ? 'text-brand-text/75' : 'text-muted-foreground/80'
              )}
            >
              <ExternalGroupTierIcon
                kind={badge.kind}
                pathMissing={badge.pathMissing}
                className="size-3"
              />
              <span className="truncate text-[11px]">{subtitle}</span>
            </span>
          )}
        </span>
      </button>
    </li>
  )
})
