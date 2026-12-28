import type {
  Agent,
  ArtifactMemberGroup,
  ArtifactRevisionMatchTarget,
  ThreadArtifact
} from '@cowoo/shared'
import { ChevronRight } from 'lucide-react'
import { useMemo, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  formatFullMessageTimestamp,
  formatMessageTimestamp
} from '@/components/thread/message-timestamp'
import { FoldContent } from '@/components/ui/fold-content'
import { cn } from '@/lib/class-names'
import { ArtifactActorBadge } from './ArtifactActorBadge'
import { ArtifactCompactRow } from './ArtifactCompactRow'
import type { ArtifactActorLabel } from './artifact-labels'
import { disambiguateArtifactNames } from './artifact-list-selectors'

export function ArtifactsByMemberView({
  groups,
  agents,
  activePath,
  archived,
  selecting,
  selected,
  actorLabel,
  onOpen,
  onDismiss,
  onReference
}: {
  groups: readonly ArtifactMemberGroup[]
  agents: readonly Agent[]
  activePath?: string | null
  archived: boolean
  selecting: boolean
  selected: ReadonlySet<string>
  actorLabel: ArtifactActorLabel
  onOpen(
    artifact: ThreadArtifact,
    event: MouseEvent,
    pin: boolean,
    revisionTarget?: ArtifactRevisionMatchTarget | null
  ): void
  onDismiss(artifact: ThreadArtifact): void
  onReference(artifacts: readonly ThreadArtifact[], ask: boolean): void
}) {
  const { i18n } = useTranslation()
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const collisions = useMemo(
    () => disambiguateArtifactNames(groups.flatMap((group) => group.artifacts)),
    [groups]
  )

  function toggleGroup(memberKey: string) {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(memberKey)) next.delete(memberKey)
      else next.add(memberKey)
      return next
    })
  }

  return (
    <div className="space-y-1">
      {groups.map((group) => {
        const open = !collapsed.has(group.memberKey)
        const agent =
          group.authorKind === 'agent' && group.agentId
            ? agents.find(({ id }) => id === group.agentId)
            : undefined
        const name = actorLabel(group.authorKind, group.agentId)
        return (
          <section key={group.memberKey} data-artifact-member-group={group.memberKey}>
            <button
              type="button"
              aria-expanded={open}
              data-artifact-member-toggle={group.memberKey}
              className="flex h-7 w-full items-center gap-1.5 rounded-md px-1.5 text-left transition-colors hover:bg-accent/70"
              onClick={() => toggleGroup(group.memberKey)}
            >
              <ChevronRight
                className={cn(
                  'size-3 shrink-0 text-muted-foreground motion-safe:transition-transform',
                  open && 'rotate-90'
                )}
              />
              <ArtifactActorBadge kind={group.authorKind} agent={agent} size="sm" />
              <span className="min-w-0 truncate text-xs font-medium text-foreground">{name}</span>
              <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-muted-foreground">
                <span>{group.artifacts.length}</span>
                <span aria-hidden="true">·</span>
                <time
                  dateTime={new Date(group.latestUpdatedAt).toISOString()}
                  title={formatFullMessageTimestamp(group.latestUpdatedAt, i18n.language)}
                >
                  {formatMessageTimestamp(group.latestUpdatedAt, i18n.language)}
                </time>
              </span>
            </button>
            <FoldContent open={open}>
              <div className="ml-2 space-y-0.5 border-l border-border/80 pt-0.5 pl-1.5">
                {group.artifacts.map((artifact) => (
                  <ArtifactCompactRow
                    key={`${group.memberKey}:${artifact.id}`}
                    rowKey={`member-${group.memberKey}-${artifact.id}`}
                    artifact={artifact}
                    agents={agents}
                    showActor={false}
                    showTime
                    collisionPrefix={collisions.get(artifact.id)}
                    actorLabel={actorLabel}
                    active={activePath === artifact.logicalPath}
                    selecting={selecting}
                    selected={selected.has(artifact.id)}
                    archived={archived}
                    onOpen={(event, pin) =>
                      onOpen(artifact, event, pin, {
                        turnId: artifact.latestTurnId,
                        occurredAt: artifact.updatedAt,
                        authorKind: artifact.updatedByKind,
                        agentId: artifact.updatedByAgentId
                      })
                    }
                    onDismiss={() => onDismiss(artifact)}
                    onReference={(ask) => onReference([artifact], ask)}
                  />
                ))}
              </div>
            </FoldContent>
          </section>
        )
      })}
    </div>
  )
}
