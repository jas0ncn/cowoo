import type { AgentGrowthEvent } from '@cowoo/shared'
import { CheckCheck, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PopoverContent } from '@/components/ui/popover'
import {
  markAllGrowthEventsRead,
  markGrowthEventRead,
  revertGrowthEvent
} from '@/services/daemon-growth-client'
import { useGrowthEventsStore } from '@/state/growth-events-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { GrowthEventRow } from './GrowthEventRow'
import { findAgentById, triggerLeadLearn } from './growth-helpers'

interface GrowthNotiPopoverProps {
  readonly onClose: () => void
  readonly onOpenDomainMap?: (projectId: string) => void
  readonly onRefreshViaLearn?: (projectId: string) => void
}

export function GrowthNotiPopover({
  onClose,
  onOpenDomainMap,
  onRefreshViaLearn
}: GrowthNotiPopoverProps) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const agentsByProject = useWorkspaceStore((s) => s.agentsByProject)
  const events = useGrowthEventsStore((s) => s.events)
  const unreadCount = useGrowthEventsStore((s) => s.unreadCount)
  const markAllReadLocally = useGrowthEventsStore((s) => s.markAllReadLocally)
  const updateEvent = useGrowthEventsStore((s) => s.updateEvent)
  const openDiffDialog = useGrowthEventsStore((s) => s.openDiffDialog)
  const [markingAll, setMarkingAll] = useState(false)
  const [revertingId, setRevertingId] = useState<string | null>(null)

  const handleMarkAllRead = async () => {
    if (!daemon || unreadCount === 0 || markingAll) return
    setMarkingAll(true)
    try {
      await markAllGrowthEventsRead(daemon)
      markAllReadLocally()
    } finally {
      setMarkingAll(false)
    }
  }

  const markRead = async (event: AgentGrowthEvent) => {
    if (!daemon || event.readAt !== null) return
    const updated = await markGrowthEventRead(daemon, event.id).catch(() => null)
    if (updated) updateEvent(updated)
  }

  const handleViewDiff = (event: AgentGrowthEvent) => {
    void markRead(event)
    openDiffDialog(event.id)
    onClose()
  }

  const handleRevert = async (event: AgentGrowthEvent) => {
    if (!daemon || revertingId === event.id) return
    setRevertingId(event.id)
    try {
      const result = await revertGrowthEvent(daemon, event.id)
      updateEvent(result.event)
      if (result.status === 'conflict') {
        openDiffDialog(event.id)
        onClose()
      }
    } finally {
      setRevertingId((current) => (current === event.id ? null : current))
    }
  }

  const handleRefreshLearn = (event: AgentGrowthEvent) => {
    void markRead(event)
    onClose()
    if (!event.projectId) return
    if (onRefreshViaLearn) {
      onRefreshViaLearn(event.projectId)
      return
    }
    if (daemon) void triggerLeadLearn(daemon, event.projectId)
  }

  return (
    <PopoverContent
      side="top"
      align="end"
      sideOffset={6}
      className="w-[380px] max-w-[calc(100vw-1rem)] overflow-hidden p-0"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate text-xs font-semibold text-foreground">
            {t('growth.activityTitle', 'Growth Activity')}
          </h3>
          {unreadCount > 0 && (
            <Badge variant="brand" className="px-1.5 py-0 text-[10px] tabular-nums">
              {unreadCount}
            </Badge>
          )}
        </div>
        <Button
          variant="ghost"
          size="xs"
          disabled={!daemon || unreadCount === 0 || markingAll}
          onClick={() => void handleMarkAllRead()}
        >
          <CheckCheck className="size-3.5" aria-hidden="true" />
          {t('growth.markAllRead', 'Mark all read')}
        </Button>
      </div>

      {events.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-8 text-center">
          <Sparkles className="mb-2 size-5 text-muted-foreground/60" aria-hidden="true" />
          <p className="text-xs font-medium text-foreground">
            {t('growth.activityEmptyTitle', 'No growth activity yet')}
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            {t(
              'growth.activityEmptyHint',
              'Memory updates, skill creations, and domain map alerts appear here.'
            )}
          </p>
        </div>
      ) : (
        <div className="max-h-[60vh] divide-y divide-border/75 overflow-y-auto">
          {events.map((event) => (
            <GrowthEventRow
              key={event.id}
              event={event}
              agent={findAgentById(agentsByProject, event.agentId)}
              reverting={revertingId === event.id}
              onViewDiff={handleViewDiff}
              onRevert={(target) => void handleRevert(target)}
              onRefreshLearn={handleRefreshLearn}
              onOpenDomainMap={
                onOpenDomainMap
                  ? (projectId) => {
                      onClose()
                      onOpenDomainMap(projectId)
                    }
                  : undefined
              }
            />
          ))}
        </div>
      )}
    </PopoverContent>
  )
}
