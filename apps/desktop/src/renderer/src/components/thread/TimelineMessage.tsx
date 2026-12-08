import { memo, type ComponentProps } from 'react'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { MessageActionBar } from './MessageActionBar'
import { MessageItem } from './MessageItem'

type Props = Omit<ComponentProps<typeof MessageItem>, 'message'> & {
  threadId: string
  messageIndex: number
  messageId: string
}

export const TimelineMessage = memo(function TimelineMessage({
  threadId,
  messageIndex,
  messageId,
  ...props
}: Props) {
  const message = useThreadMessagesStore((s) => s.messagesByThread[threadId]?.[messageIndex])
  if (!message || message.id !== messageId) return null
  return (
    <>
      <MessageItem {...props} message={message} />
      {(message.senderType !== 'agent' || message.status !== 'streaming') && (
        <MessageActionBar
          projectId={props.projectId}
          message={message}
          isDirectChat={Boolean(props.isDirectChat)}
          agent={props.agentsById.get(message.senderAgentId ?? '')}
        />
      )}
    </>
  )
})
