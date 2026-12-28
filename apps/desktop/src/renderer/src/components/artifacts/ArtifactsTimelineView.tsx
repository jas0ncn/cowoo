import type {
  Agent,
  ArtifactRevisionMatchTarget,
  ArtifactTimelineTurn,
  ThreadArtifact
} from '@cowoo/shared'
import { LocateFixed } from 'lucide-react'
import { useMemo, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Button } from '@/components/ui/button'
import {
  formatFullMessageTimestamp,
  formatMessageTimestamp
} from '@/components/thread/message-timestamp'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { ArtifactCompactRow } from './ArtifactCompactRow'
import type { ArtifactActorLabel } from './artifact-labels'
import { disambiguateArtifactNames } from './artifact-list-selectors'

export function ArtifactsTimelineView({
  turns,
  agents,
  threadId,
  activePath,
  archived,
  selecting,
  selected,
  actorLabel,
  onOpen,
  onDismiss,
  onReference
}: {
  turns: readonly ArtifactTimelineTurn[]
  agents: readonly Agent[]
  threadId: string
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
  const { t, i18n } = useTranslation()
  const visibleTurns = useMemo(() => turns.filter((turn) => turn.artifacts.length > 0), [turns])
  const collisions = useMemo(
    () => disambiguateArtifactNames(visibleTurns.flatMap((turn) => turn.artifacts)),
    [visibleTurns]
  )

  return (
    <div className="space-y-2.5">
      {visibleTurns.map((turn) => {
        const agent = agents.find(({ id }) => id === turn.agentId)
        const jumpLabel = t('artifacts.locateMessage')
        return (
          <section key={turn.turnKey} className="relative border-l border-border pl-2">
            <div className="group/turn flex h-[22px] items-center gap-1.5 px-1">
              <span className="absolute top-2 left-[-4px] size-2 rounded-full border-2 border-brand-text bg-background" />
              {agent && <AgentAvatar agent={agent} className="size-3.5 shrink-0 text-[8px]" />}
              <span className="min-w-0 truncate text-[11px] font-semibold text-foreground">
                {actorLabel(turn.authorKind, turn.agentId)}
              </span>
              <time
                className="mr-auto shrink-0 text-[10px] text-muted-foreground"
                dateTime={new Date(turn.timestamp).toISOString()}
                title={formatFullMessageTimestamp(turn.timestamp, i18n.language)}
              >
                {formatMessageTimestamp(turn.timestamp, i18n.language)}
              </time>
              {turn.messageId && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  title={jumpLabel}
                  aria-label={jumpLabel}
                  className="opacity-0 transition-opacity group-hover/turn:opacity-100 focus-visible:opacity-100"
                  onClick={() =>
                    useComposerDiffRefsStore.getState().jumpToMessage(threadId, turn.messageId!)
                  }
                >
                  <LocateFixed />
                </Button>
              )}
            </div>
            <div className="mt-0.5 space-y-0.5">
              {turn.artifacts.map((artifact) => (
                <ArtifactCompactRow
                  key={`${turn.turnKey}:${artifact.id}`}
                  rowKey={`turn-${turn.turnKey}-${artifact.id}`}
                  artifact={artifact}
                  agents={agents}
                  showActor={false}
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
          </section>
        )
      })}
    </div>
  )
}
