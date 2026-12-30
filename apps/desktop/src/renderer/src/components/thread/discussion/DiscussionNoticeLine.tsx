import { useUiShellStore } from '@/state/ui-shell-store'
import type { Agent, Message } from '@cowoo/shared'
import { MessagesSquare } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { EMPTY_DISCUSSIONS, useThreadDiscussionsStore } from '@/state/thread-discussions-store'

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(1, Math.round(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes === 0) return `${seconds}s`
  return `${minutes}m ${seconds}s`
}

export const DiscussionNoticeLine = memo(function DiscussionNoticeLine({
  projectId,
  threadId,
  notice,
  agentsById
}: {
  projectId?: string | null
  readonly threadId: string
  readonly notice: NonNullable<Message['discussionNotice']>
  readonly agentsById: ReadonlyMap<string, Agent>
}) {
  const { t } = useTranslation()
  const discussion = useThreadDiscussionsStore((s) =>
    notice.kind === 'closed'
      ? (s.discussionsByThread[threadId] ?? EMPTY_DISCUSSIONS).find(
          (item) => item.id === notice.discussionId
        )
      : undefined
  )
  const rawName =
    (notice.agentId ? agentsById.get(notice.agentId)?.name : undefined) ?? notice.agentName

  const action = {
    disabled: !projectId,
    onClick: () =>
      projectId &&
      useUiShellStore.getState().openTool({
        kind: 'discussion',
        projectId,
        threadId,
        discussionId: notice.discussionId,
        topic: notice.topic
      })
  }
  const peek = projectId && (
    <span className="hidden text-brand-text group-hover:inline group-focus-visible:inline">
      {t('discussion.peek')} →
    </span>
  )
  if (notice.kind === 'opened') {
    const agent = rawName ? `@${rawName}` : t('agent.genericName', 'Agent')
    return (
      <button
        type="button"
        {...action}
        className="group mx-auto max-w-full enabled:hover:text-brand-text flex justify-center items-center gap-1.5 py-6 text-xs text-muted-foreground"
      >
        <MessagesSquare className="size-3.5 shrink-0 text-muted-foreground/70" aria-hidden="true" />
        <span className="min-w-0 truncate">
          {t('discussion.noticeOpened', {
            agent,
            topic: notice.topic,
            defaultValue: '{{agent}} opened discussion: {{topic}}'
          })}
        </span>
        {peek}
      </button>
    )
  }

  const durationLabel =
    discussion?.closedAt != null ? formatDuration(discussion.closedAt - discussion.createdAt) : null

  return (
    <button
      type="button"
      {...action}
      className="group mx-auto max-w-full enabled:hover:text-brand-text flex flex-wrap justify-center items-center gap-1.5 py-6 text-xs text-muted-foreground"
    >
      <MessagesSquare className="size-3.5 shrink-0 text-muted-foreground/70" aria-hidden="true" />
      <span className="truncate">
        {rawName
          ? t('discussion.noticeClosedByAgent', {
              agent: `@${rawName}`,
              defaultValue: '{{agent}} closed discussion'
            })
          : t('discussion.noticeClosedByUser', { defaultValue: 'You closed discussion' })}
      </span>
      {discussion && (
        <>
          <span className="inline-flex shrink-0 items-center -space-x-1">
            {discussion.participants.map((participant) => {
              const agent = agentsById.get(participant.agentId)
              if (!agent) return null
              return (
                <AgentAvatar
                  key={agent.id}
                  agent={agent}
                  size="sm"
                  className="size-4 ring-1 ring-background"
                />
              )
            })}
          </span>
          <span aria-hidden="true">·</span>
          <span className="shrink-0 tabular-nums">
            {t('discussion.closedSummary', {
              count: discussion.messageCount,
              duration: durationLabel ?? '',
              defaultValue: durationLabel
                ? '{{count}} peer msgs · {{duration}}'
                : '{{count}} peer msgs'
            })}
          </span>
        </>
      )}
      {peek}
    </button>
  )
})
