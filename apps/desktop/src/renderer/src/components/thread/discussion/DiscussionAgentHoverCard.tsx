import type { Agent, ThreadDiscussion, Message } from '@cowoo/shared'
import { HoverCard } from 'radix-ui'
import { useState, useEffect, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar, agentToneClass } from '@/components/avatar/AgentAvatar'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { BrowserOcclusionGuard } from '@/state/browser-occlusion'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useThreadInteractionsStore } from '@/state/thread-interactions-store'
import { describeToolStep } from '../step-summary-formatter'
import { resolveParticipantActivity } from './discussion-activity'

type Activity = ReturnType<typeof resolveParticipantActivity>
export function DiscussionAgentHoverCard({
  agent,
  discussion,
  idleTooltipName,
  children
}: {
  agent: Agent
  discussion: ThreadDiscussion
  idleTooltipName?: boolean
  children: (activity: Activity) => ReactElement
}) {
  const anchor = useThreadMessagesStore((s) =>
    discussion.status === 'open'
      ? s.messagesByThread[discussion.threadId]?.findLast(
          (m) => m.senderAgentId === agent.id && m.status === 'streaming'
        )
      : undefined
  )
  const waiting = useThreadInteractionsStore(
    (s) =>
      anchor && s.interactionsByThread[discussion.threadId]?.some((i) => i.messageId === anchor.id)
  )
  if (!anchor)
    return idleTooltipName ? (
      <Tooltip>
        <TooltipTrigger asChild>{children('idle')}</TooltipTrigger>
        <TooltipContent>{agent.name}</TooltipContent>
      </Tooltip>
    ) : (
      children('idle')
    )
  const activity = resolveParticipantActivity(
    agent.id,
    [anchor],
    new Set(waiting ? [anchor.id] : [])
  )
  return (
    <HoverCard.Root openDelay={180} closeDelay={160}>
      <HoverCard.Trigger asChild>{children(activity)}</HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content
          side="top"
          collisionPadding={12}
          sideOffset={6}
          className="z-[100] w-80 max-w-[90vw] space-y-2 rounded-xl border border-border bg-popover p-3 text-xs text-popover-foreground shadow-lg"
        >
          <BrowserOcclusionGuard />
          <LiveActivity anchor={anchor} agent={agent} activity={activity} />
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  )
}
function LiveActivity({
  anchor,
  agent,
  activity
}: {
  anchor: Message
  agent: Agent
  activity: Activity
}) {
  const { t } = useTranslation()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.floor((now - anchor.createdAt) / 1000))
  const thinking = anchor.steps.findLast((s) => s.kind === 'thinking')?.text
  const tools = anchor.steps.filter((s) => s.kind === 'tool').slice(-3)
  return (
    <>
      <div className="flex items-center gap-1.5">
        <AgentAvatar agent={agent} activity={activity} className="size-6" />
        <strong className={'min-w-0 flex-1 truncate ' + agentToneClass(agent)}>{agent.name}</strong>
        <span className="rounded-full bg-brand-soft px-2 py-0.5 text-brand-text">
          {t(
            activity === 'waiting'
              ? 'discussion.waiting'
              : activity === 'working'
                ? 'discussion.working'
                : 'workspace.thinking'
          )}
        </span>
        <time className="tabular-nums text-muted-foreground">
          {String(Math.floor(seconds / 60)).padStart(2, '0')}:
          {String(seconds % 60).padStart(2, '0')}
        </time>
      </div>
      {thinking && (
        <p className="line-clamp-5 whitespace-pre-wrap break-words rounded-md bg-muted/60 p-2 leading-relaxed">
          {thinking}
        </p>
      )}
      {tools.map((step, i) => {
        const { verb, target } = describeToolStep(step, t)
        return (
          <div key={i} className="flex items-center gap-2">
            <span
              className={
                step.status === 'running'
                  ? 'animate-pulse text-status-working'
                  : step.status === 'error'
                    ? 'text-destructive'
                    : 'text-status-ready'
              }
            >
              {step.status === 'running' ? '●' : step.status === 'error' ? '✕' : '✓'}
            </span>
            <span className="max-w-28 truncate font-medium">{step.name || verb}</span>
            <span className="flex-1 truncate text-muted-foreground">{target}</span>
          </div>
        )
      })}
    </>
  )
}
