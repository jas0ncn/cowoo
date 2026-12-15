import type { Agent, ArtifactTimelineTurn, ThreadArtifact } from '@cowoo/shared'
import { CornerDownLeft, LocateFixed } from 'lucide-react'
import { useEffect, useState, type MouseEvent } from 'react'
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

export function ArtifactsTimelineList({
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
  onOpen(artifact: ThreadArtifact, event: MouseEvent, pin: boolean): void
  onDismiss(artifact: ThreadArtifact): void
  onReference(artifacts: readonly ThreadArtifact[], ask: boolean): void
}) {
  const { t, i18n } = useTranslation()
  const [highlight, setHighlight] = useState('')
  useEffect(() => {
    if (!highlight) return
    const timer = setTimeout(() => setHighlight(''), 1600)
    return () => clearTimeout(timer)
  }, [highlight])

  return turns.map((turn) => {
    const agent = agents.find(({ id }) => id === turn.agentId)
    const live = turn.artifacts.filter(({ status }) => status !== 'deleted')
    const jump = t('artifacts.locateMessage')
    const add = t('artifacts.addTurn')
    return (
      <section key={turn.turnKey} className="relative mb-2.5 border-l border-border pl-1.5">
        <div className="flex h-[22px] items-center gap-1 px-1">
          <span className="absolute top-2 left-[-4px] size-2 rounded-full border-2 border-brand-text bg-background" />
          {agent && <AgentAvatar agent={agent} className="size-3.5 shrink-0 text-[8px]" />}
          <span className="min-w-0 truncate text-[11px] font-semibold">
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
              title={jump}
              aria-label={jump}
              onClick={() =>
                useComposerDiffRefsStore.getState().jumpToMessage(threadId, turn.messageId!)
              }
            >
              <LocateFixed />
            </Button>
          )}
          {!archived && live.length > 0 && (
            <Button
              variant="ghost"
              size="icon-xs"
              title={add}
              aria-label={add}
              onClick={() => onReference(live, false)}
            >
              <CornerDownLeft />
            </Button>
          )}
        </div>
        {turn.artifacts.map((artifact) => (
          <ArtifactCompactRow
            key={artifact.id}
            artifact={artifact}
            actorLabel={actorLabel}
            active={activePath === artifact.logicalPath}
            selecting={selecting}
            selected={selected.has(artifact.id)}
            archived={archived}
            highlight={highlight === artifact.id}
            onOpen={(event, pin) => onOpen(artifact, event, pin)}
            onDismiss={() => onDismiss(artifact)}
            onReference={(ask) => onReference([artifact], ask)}
          />
        ))}
        {turn.movedToLaterTurns.length > 0 && (
          <div className="flex items-center gap-1.5 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">
              {turn.movedToLaterTurns.length === 1
                ? t('artifacts.movedOne', { file: turn.movedToLaterTurns[0]?.fileName })
                : t('artifacts.movedMany', { count: turn.movedToLaterTurns.length })}
            </span>
            <Button
              variant="ghost"
              size="xs"
              className="text-[10px] text-brand-text"
              onClick={() => {
                const id = turn.movedToLaterTurns[0]!.artifactId
                document
                  .getElementById(`artifact-row-${id}`)
                  ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
                setHighlight(id)
              }}
            >
              {t('artifacts.viewUpdated')}
            </Button>
          </div>
        )}
      </section>
    )
  })
}
