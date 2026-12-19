import type { Agent, MessageReaction } from '@cowoo/shared'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useUserMessageReactions } from './user-message-reactions'

const ENTRY_BEAT_MS = 280
const EXIT_DURATION_MS = 180

type ReactionPhase = 'idle' | 'entering' | 'exiting'

interface ReactionGroup {
  readonly emoji: string
  readonly agentIds: string[]
}

function groupReactionsByEmoji(reactions: readonly MessageReaction[]): ReactionGroup[] {
  const groups = new Map<string, string[]>()
  for (const reaction of reactions) {
    if (reaction.actorType !== 'agent') continue
    const existing = groups.get(reaction.emoji)
    if (existing) {
      if (!existing.includes(reaction.actorId)) existing.push(reaction.actorId)
    } else {
      groups.set(reaction.emoji, [reaction.actorId])
    }
  }
  return Array.from(groups, ([emoji, agentIds]) => ({ emoji, agentIds }))
}

interface ReactionPillProps {
  readonly emoji: string
  readonly agentIds: readonly string[]
  readonly agentsById: ReadonlyMap<string, Agent>
  readonly phase: ReactionPhase
}

function ReactionPill({ emoji, agentIds, agentsById, phase }: ReactionPillProps) {
  const { t } = useTranslation()
  const agents = agentIds
    .map((id) => agentsById.get(id))
    .filter((agent): agent is Agent => Boolean(agent))
  const names = agents.map((agent) => agent.name).join(', ') || t('agent.genericName', 'Agent')
  const label = t('workspace.agentReactingWorking', { names })

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="status"
          aria-label={label}
          data-state={phase}
          className={cn(
            'user-reaction-pill mb-1 inline-flex shrink-0 items-center gap-1 rounded-full border border-border/70 bg-card/90 px-1.5 py-0.5 shadow-2xs',
            phase === 'exiting' && 'pointer-events-none'
          )}
        >
          {agents.length > 0 && (
            <span className="inline-flex items-center -space-x-1">
              {agents.map((agent) => (
                <AgentAvatar
                  key={agent.id}
                  agent={agent}
                  size="sm"
                  className="size-4 ring-1 ring-card"
                />
              ))}
            </span>
          )}
          <span className="user-reaction-emoji text-xs leading-none" aria-hidden="true">
            {emoji}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="left">{label}</TooltipContent>
    </Tooltip>
  )
}

interface UserMessageReactionsProps {
  readonly threadId: string
  readonly messageId: string
  readonly messageCreatedAt: number
  readonly agentsById: ReadonlyMap<string, Agent>
}

export const UserMessageReactions = memo(function UserMessageReactions({
  threadId,
  messageId,
  messageCreatedAt,
  agentsById
}: UserMessageReactionsProps) {
  const reactions = useUserMessageReactions(threadId, messageId)
  const groups = useMemo(() => groupReactionsByEmoji(reactions), [reactions])
  const [{ renderedGroups, phase }, setVisual] = useState<{
    renderedGroups: ReactionGroup[]
    phase: ReactionPhase
  }>(() => {
    if (groups.length > 0 && Date.now() - messageCreatedAt >= ENTRY_BEAT_MS) {
      return { renderedGroups: groups, phase: 'entering' }
    }
    return { renderedGroups: [], phase: 'idle' }
  })
  const phaseRef = useRef<ReactionPhase>(phase)
  const hasRenderedRef = useRef(renderedGroups.length > 0)
  phaseRef.current = phase
  hasRenderedRef.current = renderedGroups.length > 0

  useEffect(() => {
    let timer: number | undefined

    if (groups.length > 0) {
      if (phaseRef.current === 'idle') {
        const remainingBeat = Math.max(0, ENTRY_BEAT_MS - (Date.now() - messageCreatedAt))
        if (remainingBeat > 0) {
          timer = window.setTimeout(() => {
            setVisual({ renderedGroups: groups, phase: 'entering' })
          }, remainingBeat)
        } else {
          setVisual({ renderedGroups: groups, phase: 'entering' })
        }
      } else {
        setVisual({ renderedGroups: groups, phase: 'entering' })
      }
    } else if (hasRenderedRef.current) {
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (reduced) {
        setVisual({ renderedGroups: [], phase: 'idle' })
      } else {
        setVisual((prev) => ({ ...prev, phase: 'exiting' }))
        timer = window.setTimeout(() => {
          setVisual({ renderedGroups: [], phase: 'idle' })
        }, EXIT_DURATION_MS)
      }
    }

    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [groups, messageCreatedAt])

  if (renderedGroups.length === 0) return null

  return (
    <div className="flex shrink-0 items-center gap-1">
      {renderedGroups.map((group) => (
        <ReactionPill
          key={group.emoji}
          emoji={group.emoji}
          agentIds={group.agentIds}
          agentsById={agentsById}
          phase={phase}
        />
      ))}
    </div>
  )
})
