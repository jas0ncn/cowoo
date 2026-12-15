import { useShallow } from 'zustand/react/shallow'
import { memo, type ComponentProps } from 'react'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { EMPTY_DISCUSSIONS, useThreadDiscussionsStore } from '@/state/thread-discussions-store'
import { ClosedDiscussionBar } from './discussion/ClosedDiscussionBar'
import { MessageActionBar } from './MessageActionBar'
import { MessageItem } from './MessageItem'
import { ThreadOriginNotice } from './ThreadOriginNotice'

type Props = Omit<ComponentProps<typeof MessageItem>, 'message'> & {
  quoteKey?: string
  threadId: string
  entries: readonly { messageIndex: number; id: string }[]
}

export const TimelineMessage = memo(function TimelineMessage({
  threadId,
  quoteKey,
  entries,
  ...props
}: Props) {
  const [first, publication] = useThreadMessagesStore(
    useShallow((s) =>
      entries.flatMap(({ messageIndex, id }) => {
        const entry = s.messagesByThread[threadId]?.[messageIndex]
        return entry?.id === id ? [entry] : []
      })
    )
  )
  const message = publication ?? first
  const closedDiscussion = useThreadDiscussionsStore((s) =>
    message
      ? (s.discussionsByThread[threadId] ?? EMPTY_DISCUSSIONS).find(
          (item) => item.status === 'closed' && item.summaryMessageId === message.id
        )
      : undefined
  )
  if (!message) return null
  if (message.threadOrigin) return <ThreadOriginNotice origin={message.threadOrigin} />

  const showFooter =
    message.status === 'error' ||
    (!message.turnAnchor && message.status !== 'streaming' && (!message.turnPending || quoteKey))

  return (
    <div className={message.senderType === 'agent' ? 'timeline-agent-message' : undefined}>
      {closedDiscussion && (
        <ClosedDiscussionBar discussion={closedDiscussion} agentsById={props.agentsById} />
      )}
      <MessageItem {...props} message={message} />
      {showFooter && (
        <MessageActionBar
          projectId={props.projectId}
          quoteKey={quoteKey}
          message={message}
          completion={publication ? first : undefined}
          isDirectChat={Boolean(props.isDirectChat)}
        />
      )}
    </div>
  )
})
