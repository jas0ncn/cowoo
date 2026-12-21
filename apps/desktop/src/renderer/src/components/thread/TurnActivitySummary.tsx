import { WOO_THREAD_ID, type Message } from '@cowoo/shared'
import { useEffect, useState, type ReactNode } from 'react'
import { ExecutionTraceFold } from './ExecutionTraceFold'
import { formatDuration } from './step-summary-formatter'

export function LiveTurnSummary({
  message,
  renderReply,
  waiting,
  identity,
  controls,
  scrollable
}: {
  readonly message: Message
  readonly renderReply: (text: string) => ReactNode
  readonly waiting?: boolean
  readonly identity: ReactNode
  readonly controls: ReactNode
  readonly scrollable?: boolean
}) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <ExecutionTraceFold
      woo={message.threadId === WOO_THREAD_ID}
      messageId={message.id}
      steps={message.steps}
      duration={formatDuration(now - message.createdAt)}
      renderReply={renderReply}
      waiting={waiting}
      identity={identity}
      controls={controls}
      scrollable={scrollable}
    />
  )
}
