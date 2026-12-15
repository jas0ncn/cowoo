import type { Message } from '@cowoo/shared'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExecutionTraceFold } from './ExecutionTraceFold'
import { formatDuration, formatTurnActivity } from './step-summary-formatter'

export function LiveTurnSummary({
  message,
  renderReply,
  waiting,
  identity,
  controls
}: {
  readonly message: Message
  readonly renderReply: (text: string) => ReactNode
  readonly waiting?: boolean
  readonly identity: ReactNode
  readonly controls: ReactNode
}) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <ExecutionTraceFold
      messageId={message.id}
      steps={message.steps}
      duration={formatDuration(now - message.createdAt)}
      renderReply={renderReply}
      waiting={waiting}
      identity={identity}
      controls={controls}
    />
  )
}

export function CompletedTurnSummary({ message, inline }: { message: Message; inline?: boolean }) {
  const { t } = useTranslation()
  if (!message.turnAnchor && !message.activity) return null
  const summary = message.activity ? formatTurnActivity(message.activity, t) : ''
  const duration = formatDuration((message.completedAt ?? message.createdAt) - message.createdAt)
  const label = [summary, duration].filter(Boolean).join(' · ')
  return (
    <div
      data-message-id={
        inline && message.turnAnchor && message.status === 'done' ? message.id : undefined
      }
      title={label}
      className={
        inline
          ? 'min-w-0 truncate pl-1 text-[11px] tabular-nums'
          : 'text-[13px] text-muted-foreground tabular-nums'
      }
    >
      {label}
    </div>
  )
}
