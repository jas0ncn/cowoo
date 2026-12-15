import type { ExternalSessionSourceKind, SessionSummary } from '@cowoo/shared'
import { memo, useRef } from 'react'
import {
  formatRelativeSessionTime,
  sessionGroupLabel,
  SessionSourceIcon
} from '@/components/thread/SessionSourceIcon'
import { cn } from '@/lib/class-names'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { beginSessionPointerDrag } from '@/state/session-drag-data'
import { useWorkspaceStore } from '@/state/workspace-store'

interface SidebarExternalSessionItemProps {
  readonly session: SessionSummary
  readonly active: boolean
}

export const SidebarExternalSessionItem = memo(function SidebarExternalSessionItem({
  session,
  active
}: SidebarExternalSessionItemProps) {
  const draggingRef = useRef(false)
  const source = session.source as ExternalSessionSourceKind
  const updatedLabel = session.updatedAt ? new Date(session.updatedAt).toLocaleString() : ''
  const relativeTime = formatRelativeSessionTime(session.updatedAt)
  const tooltip = [
    session.title,
    `${sessionGroupLabel(session.group)} · ${session.sessionId}`,
    session.cwd,
    updatedLabel
  ]
    .filter(Boolean)
    .join('\n')

  return (
    <li>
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
          'flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition',
          active
            ? 'bg-brand-soft font-semibold text-brand-text'
            : 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-foreground'
        )}
      >
        <SessionSourceIcon source={source} className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{session.title}</span>
        {relativeTime && (
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/80">
            {relativeTime}
          </span>
        )}
      </button>
    </li>
  )
})
