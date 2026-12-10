import { FileDiff, RefreshCw, Sparkles, Undo2, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { markGrowthEventRead, revertGrowthEvent } from '@/services/daemon-growth-client'
import { useGrowthEventsStore } from '@/state/growth-events-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { findAgentById, triggerLeadLearn } from './growth-helpers'

interface GrowthToastStackProps {
  readonly onOpenDomainMap?: (projectId: string) => void
  readonly onRefreshViaLearn?: (projectId: string) => void
}

export function GrowthToastStack({ onOpenDomainMap, onRefreshViaLearn }: GrowthToastStackProps) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const agentsByProject = useWorkspaceStore((s) => s.agentsByProject)
  const toasts = useGrowthEventsStore((s) => s.toasts)
  const dismissToast = useGrowthEventsStore((s) => s.dismissToast)
  const pauseToast = useGrowthEventsStore((s) => s.pauseToast)
  const resumeToast = useGrowthEventsStore((s) => s.resumeToast)
  const openDiffDialog = useGrowthEventsStore((s) => s.openDiffDialog)
  const updateEvent = useGrowthEventsStore((s) => s.updateEvent)
  const [revertingId, setRevertingId] = useState<string | null>(null)

  if (toasts.length === 0) return null

  const handleViewDiff = async (eventId: string) => {
    openDiffDialog(eventId)
    dismissToast(eventId)
    if (daemon) {
      const updated = await markGrowthEventRead(daemon, eventId).catch(() => null)
      if (updated) updateEvent(updated)
    }
  }

  const handleUndo = async (eventId: string) => {
    if (!daemon || revertingId === eventId) return
    pauseToast(eventId)
    setRevertingId(eventId)
    try {
      const result = await revertGrowthEvent(daemon, eventId)
      updateEvent(result.event)
      if (result.status === 'conflict') {
        openDiffDialog(eventId)
      }
      dismissToast(eventId)
    } catch {
      resumeToast(eventId)
    } finally {
      setRevertingId((current) => (current === eventId ? null : current))
    }
  }

  const handleRefreshLearn = (projectId: string, eventId: string) => {
    dismissToast(eventId)
    if (onRefreshViaLearn) {
      onRefreshViaLearn(projectId)
      return
    }
    if (daemon) void triggerLeadLearn(daemon, projectId)
  }

  return (
    <div
      aria-live="polite"
      data-slot="growth-toast-stack"
      className="pointer-events-none fixed right-4 bottom-8 z-50 flex w-[min(25rem,calc(100vw-2rem))] flex-col gap-2"
    >
      {toasts.map(({ event }) => {
        const agent = findAgentById(agentsByProject, event.agentId)
        const isStaleAlert = event.kind === 'freshness_stale'
        const isReverted = event.revertedAt !== null
        const reverting = revertingId === event.id
        const summary = event.summary || event.title

        return (
          <div
            key={event.id}
            role="status"
            onMouseEnter={() => pauseToast(event.id)}
            onMouseLeave={() => resumeToast(event.id)}
            className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-border bg-popover/95 px-3 py-2.5 text-popover-foreground shadow-xl backdrop-blur-md"
          >
            {agent ? (
              <AgentAvatar agent={agent} size="sm" className="mt-0.5 size-6" />
            ) : (
              <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand-text">
                <Sparkles className="size-3.5" aria-hidden="true" />
              </span>
            )}
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-foreground">
                  {agent ? `@${agent.name}` : event.title}
                </span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => dismissToast(event.id)}
                  aria-label={t('common.close', 'Close')}
                  title={t('common.close', 'Close')}
                  className="-mr-1 shrink-0 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </Button>
              </div>
              <p className="line-clamp-1 text-xs text-muted-foreground" title={summary}>
                {summary}
              </p>
              <div className="flex items-center gap-1.5">
                {isStaleAlert && event.projectId ? (
                  <>
                    {onOpenDomainMap && (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          dismissToast(event.id)
                          onOpenDomainMap(event.projectId!)
                        }}
                      >
                        {t('growth.openDomainMap', 'Domain Map')}
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => handleRefreshLearn(event.projectId!, event.id)}
                    >
                      <RefreshCw className="size-3" aria-hidden="true" />
                      {t('growth.refreshViaLearnShort', 'Refresh via /learn')}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => void handleViewDiff(event.id)}
                    >
                      <FileDiff className="size-3" aria-hidden="true" />
                      {t('growth.viewDiff', 'View Diff')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={isReverted || reverting}
                      onClick={() => void handleUndo(event.id)}
                    >
                      <Undo2 className="size-3" aria-hidden="true" />
                      {isReverted ? t('growth.reverted', 'Reverted') : t('growth.undo', 'Undo')}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
