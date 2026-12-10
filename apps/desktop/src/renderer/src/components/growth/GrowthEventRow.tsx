import type { Agent, AgentGrowthEvent } from '@cowoo/shared'
import { FileDiff, RefreshCw, Sparkles, Undo2 } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { formatRelativeGrowthTime, growthKindBadgeVariant } from './growth-helpers'

interface GrowthEventRowProps {
  readonly event: AgentGrowthEvent
  readonly agent: Agent | null
  readonly reverting: boolean
  readonly onViewDiff: (event: AgentGrowthEvent) => void
  readonly onRevert: (event: AgentGrowthEvent) => void
  readonly onRefreshLearn: (event: AgentGrowthEvent) => void
  readonly onOpenDomainMap?: (projectId: string) => void
}

export const GrowthEventRow = memo(function GrowthEventRow({
  event,
  agent,
  reverting,
  onViewDiff,
  onRevert,
  onRefreshLearn,
  onOpenDomainMap
}: GrowthEventRowProps) {
  const { t } = useTranslation()
  const isUnread = event.readAt === null
  const isReverted = event.revertedAt !== null
  const isStaleAlert = event.kind === 'freshness_stale'

  return (
    <div
      data-slot="growth-event-row"
      className={cn(
        'flex items-start gap-2.5 px-3 py-2.5 transition-colors',
        isUnread && 'bg-brand-soft/45'
      )}
    >
      {agent ? (
        <AgentAvatar agent={agent} size="sm" className="mt-0.5 size-6" />
      ) : (
        <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Sparkles className="size-3.5" aria-hidden="true" />
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {isUnread && (
              <span
                className="size-1.5 shrink-0 rounded-full bg-primary"
                aria-label={t('growth.unreadBadge', 'Unread')}
              />
            )}
            <span className="truncate text-xs font-semibold text-foreground">
              {agent ? `@${agent.name}` : event.title}
            </span>
            <Badge variant={growthKindBadgeVariant(event.kind)} className="px-1.5 py-0 text-[10px]">
              {t(`growth.kind_${event.kind}`, event.kind)}
            </Badge>
          </div>
          <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
            {formatRelativeGrowthTime(event.createdAt, t)}
          </span>
        </div>

        <p className="text-xs leading-relaxed text-foreground/90">{event.summary || event.title}</p>

        <div className="flex flex-wrap items-center gap-1.5">
          {isStaleAlert && event.projectId ? (
            <>
              <Button variant="secondary" size="xs" onClick={() => onRefreshLearn(event)}>
                <RefreshCw className="size-3" aria-hidden="true" />
                {t('growth.refreshViaLearnShort', 'Refresh via /learn')}
              </Button>
              {onOpenDomainMap && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => onOpenDomainMap(event.projectId!)}
                >
                  {t('growth.openDomainMap', 'Domain Map')}
                </Button>
              )}
            </>
          ) : event.metadata.revisionsPruned === true ? (
            <span className="text-xs text-muted-foreground">
              {t('growth.revisionsExpired', 'Revision history expired')}
            </span>
          ) : (
            <>
              <Button variant="outline" size="xs" onClick={() => onViewDiff(event)}>
                <FileDiff className="size-3" aria-hidden="true" />
                {t('growth.viewDiff', 'View Diff')}
              </Button>
              <Button
                variant="ghost"
                size="xs"
                disabled={isReverted || reverting}
                onClick={() => onRevert(event)}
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
})
