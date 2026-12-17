import { agentMentionPattern, type Agent, type Message } from '@cowoo/shared'
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  continuesAgentMessages,
  groupTimelineMessages,
  messageOrder
} from '@/state/thread-message-order'
import { DiscussionNoticeLine } from '@/components/thread/discussion/DiscussionNoticeLine'
import { ThreadOriginNotice } from '@/components/thread/ThreadOriginNotice'
import { MessageItem } from '@/components/thread/MessageItem'

export function ScreenSnapChatView({
  messages,
  agents,
  projectId
}: {
  messages: readonly Message[]
  agents: readonly Agent[]
  projectId: string
}) {
  const { t } = useTranslation()
  const timeline = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const byId = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents])
  const byName = useMemo(
    () => new Map(agents.map((agent) => [agent.name.toLowerCase(), agent])),
    [agents]
  )
  const mentions = useMemo(() => agentMentionPattern(agents.map((agent) => agent.name)), [agents])
  const order = messageOrder(messages)
  const rows = useMemo(
    () =>
      groupTimelineMessages(order).filter((row) => {
        // The compact view has no standalone activity footer for completed turns.
        const last = row.at(-1)!
        return !last.turnAnchor || last.status !== 'done'
      }),
    [order]
  )
  const followLatest = useCallback(() => {
    const list = timeline.current
    if (list && atBottom.current) list.scrollTop = list.scrollHeight
  }, [])
  useLayoutEffect(followLatest, [messages, followLatest])
  useLayoutEffect(() => {
    if (!timeline.current) return
    const observer = new ResizeObserver(followLatest)
    observer.observe(timeline.current)
    return () => observer.disconnect()
  }, [followLatest])
  return (
    <div
      className="min-h-0 flex-1 overflow-auto overscroll-contain px-4"
      data-snap-timeline
      ref={timeline}
      onScroll={(event) => {
        const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
        atBottom.current = scrollHeight - scrollTop - clientHeight < 24
      }}
    >
      {rows.length ? (
        rows.map((row, index) => {
          const message = messages[row.at(-1)!.messageIndex]!
          if (message.threadOrigin)
            return <ThreadOriginNotice key={message.id} origin={message.threadOrigin} />
          if (message.discussionNotice)
            return (
              <DiscussionNoticeLine
                key={message.id}
                threadId={message.threadId}
                notice={message.discussionNotice}
                agentsById={byId}
              />
            )
          return (
            <MessageItem
              key={message.id}
              message={message}
              continuation={continuesAgentMessages(rows[index - 1], row)}
              projectId={projectId}
              agentsById={byId}
              agentsByLowerName={byName}
              mentionPattern={mentions}
            />
          )
        })
      ) : (
        <p className="py-4 text-xs text-muted-foreground">{t('screenSnap.emptyChat')}</p>
      )}
    </div>
  )
}
