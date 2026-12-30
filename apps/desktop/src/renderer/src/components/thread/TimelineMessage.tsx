import { useShallow } from 'zustand/react/shallow'
import { memo, type ComponentProps } from 'react'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { AgentSwitchNoticeLine } from './AgentSwitchNoticeLine'
import { DiscussionNoticeLine } from './discussion/DiscussionNoticeLine'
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
  if (!message) return null
  if (message.threadOrigin) return <ThreadOriginNotice origin={message.threadOrigin} />
  if (message.discussionNotice) {
    return (
      <DiscussionNoticeLine
        projectId={props.projectId}
        threadId={threadId}
        notice={message.discussionNotice}
        agentsById={props.agentsById}
      />
    )
  }
  if (message.agentSwitchNotice) {
    return (
      <AgentSwitchNoticeLine
        notice={message.agentSwitchNotice}
        isDirectChat={Boolean(props.isDirectChat)}
      />
    )
  }

  const showFooter =
    message.status === 'error' ||
    (!message.turnAnchor && message.status !== 'streaming' && (!message.turnPending || quoteKey))

  return (
    <div
      data-message-id={
        publication && first?.turnAnchor && first.status === 'done' ? first.id : undefined
      }
      className={message.senderType === 'agent' ? 'timeline-agent-message' : undefined}
    >
      <MessageItem {...props} message={message} />
      {showFooter && (
        <MessageActionBar
          projectId={props.projectId}
          quoteKey={quoteKey}
          message={message}
          isDirectChat={Boolean(props.isDirectChat)}
        />
      )}
    </div>
  )
})
