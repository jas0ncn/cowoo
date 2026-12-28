import type { Agent, ThreadArtifact } from '@cowoo/shared'
import { Check } from 'lucide-react'
import type { MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { formatMessageTimestamp } from '@/components/thread/message-timestamp'
import { ArtifactActorBadge, ArtifactRowTooltipContent } from './ArtifactActorBadge'
import { ArtifactFileBadge } from './ArtifactFileBadge'
import { ArtifactRowActions } from './ArtifactRowActions'
import type { ArtifactActorLabel } from './artifact-labels'

export function ArtifactCompactRow({
  artifact,
  agents,
  rowKey,
  showActor = false,
  showTime = false,
  collisionPrefix,
  active,
  selected,
  selecting,
  archived,
  actorLabel,
  onOpen,
  onDismiss,
  onReference
}: {
  artifact: ThreadArtifact
  agents: readonly Agent[]
  rowKey?: string
  showActor?: boolean
  showTime?: boolean
  collisionPrefix?: string
  active: boolean
  selected: boolean
  selecting: boolean
  archived: boolean
  actorLabel: ArtifactActorLabel
  onOpen(event: MouseEvent, pin: boolean): void
  onDismiss(): void
  onReference(ask: boolean): void
}) {
  const { t, i18n } = useTranslation()
  const removed = artifact.status === 'deleted'
  const actorAgent =
    artifact.updatedByKind === 'agent' && artifact.updatedByAgentId
      ? agents.find(({ id }) => id === artifact.updatedByAgentId)
      : undefined
  const actorName = actorLabel(artifact.updatedByKind, artifact.updatedByAgentId)
  const actorStatusTitle = t(`artifactActorAction.${artifact.status}`, { actor: actorName })

  const statusLetter = artifact.status === 'added' ? 'A' : artifact.status === 'deleted' ? 'D' : 'M'
  const statusColor =
    artifact.status === 'added'
      ? 'text-status-ready'
      : artifact.status === 'deleted'
        ? 'text-muted-foreground'
        : 'text-brand-text'

  return (
    <div
      id={`artifact-row-${rowKey ?? artifact.id}`}
      data-artifact-row={artifact.logicalPath}
      data-artifact-action={artifact.status}
      className={cn(
        'group flex h-[30px] min-w-0 items-center rounded-md px-0.5 hover:bg-accent focus-within:bg-accent',
        (active || selected) && 'bg-brand-soft',
        selected && 'ring-1 ring-inset ring-brand-text/60'
      )}
    >
      <Tooltip delayDuration={400}>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="xs"
            aria-pressed={selecting && !removed ? selected : undefined}
            aria-current={active ? 'true' : undefined}
            aria-label={artifact.fileName}
            className="h-full min-w-0 flex-1 justify-start gap-1.5 px-1 hover:bg-transparent"
            onMouseDown={(event) => {
              if (event.shiftKey) event.preventDefault()
            }}
            onClick={(event) => {
              if (!removed || (!selecting && !event.shiftKey && !event.metaKey && !event.ctrlKey)) {
                onOpen(event, false)
              }
            }}
            onDoubleClick={(event) => {
              if (!removed && !selecting) onOpen(event, true)
            }}
          >
            {selecting && !removed && (
              <span
                className={cn(
                  'grid size-3 shrink-0 place-items-center rounded-sm border border-input',
                  selected && 'border-primary bg-primary text-primary-foreground'
                )}
              >
                {selected && <Check className="size-2.5!" />}
              </span>
            )}
            <ArtifactFileBadge artifact={artifact} />
            <span
              className={cn(
                'min-w-0 truncate text-xs',
                removed && 'text-muted-foreground line-through'
              )}
            >
              {artifact.fileName}
            </span>
            {collisionPrefix && (
              <span className="max-w-20 shrink-0 truncate font-mono text-[10px] text-muted-foreground">
                {collisionPrefix}
              </span>
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="left" className="max-w-64 space-y-1.5 break-all">
          <ArtifactRowTooltipContent
            artifact={artifact}
            agent={actorAgent}
            actorLabel={actorLabel}
          />
        </TooltipContent>
      </Tooltip>

      <div className="relative flex shrink-0 items-center pr-1">
        <div
          title={actorStatusTitle}
          data-artifact-actor-meta={showActor ? artifact.updatedByKind : undefined}
          className={cn(
            'flex items-center gap-1',
            !selecting && 'group-hover:hidden group-focus-within:hidden'
          )}
        >
          {showTime && (
            <time
              dateTime={new Date(artifact.updatedAt).toISOString()}
              className="shrink-0 text-[10px] text-muted-foreground tabular-nums"
            >
              {formatMessageTimestamp(artifact.updatedAt, i18n.language)}
            </time>
          )}
          {showActor && <ArtifactActorBadge kind={artifact.updatedByKind} agent={actorAgent} />}
          <span
            className={cn('w-3.5 text-center font-mono text-[10px] font-semibold', statusColor)}
          >
            {statusLetter}
          </span>
        </div>
        {!selecting && (
          <ArtifactRowActions
            artifact={artifact}
            archived={archived}
            onDismiss={onDismiss}
            onReference={onReference}
          />
        )}
      </div>
    </div>
  )
}
