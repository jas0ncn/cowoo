import { useShallow } from 'zustand/react/shallow'
import { memo, type ComponentProps } from 'react'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { MessageActionBar } from './MessageActionBar'
import { MessageItem } from './MessageItem'
import { ThreadOriginNotice } from './ThreadOriginNotice'

type Props = Omit<ComponentProps<typeof MessageItem>, 'message' | 'followingMessages'> & {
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
  const [message, ...followingMessages] = useThreadMessagesStore(
    useShallow((s) =>
      entries.flatMap(({ messageIndex, id }) => {
        const entry = s.messagesByThread[threadId]?.[messageIndex]
        return entry?.id === id ? [entry] : []
      })
    )
  )
  if (!message) return null
  if (message.threadOrigin) return <ThreadOriginNotice origin={message.threadOrigin} />

  const published = followingMessages.at(-1) ?? (message.turnAnchor ? undefined : message)

  return (
    <>
      <MessageItem {...props} message={message} followingMessages={followingMessages} />
      {published && published.status !== 'streaming' && (!published.turnPending || quoteKey) && (
        <MessageActionBar
          projectId={props.projectId}
          quoteKey={quoteKey}
          message={published}
          isDirectChat={Boolean(props.isDirectChat)}
        />
      )}
    </>
  )
})
