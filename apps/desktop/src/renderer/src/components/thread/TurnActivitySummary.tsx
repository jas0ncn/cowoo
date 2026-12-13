import type { Message } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExecutionTraceFold } from './ExecutionTraceFold'
import { formatDuration, formatTurnActivity } from './step-summary-formatter'

export function TurnActivitySummary({
  message,
  renderReply
}: {
  readonly message: Message
  readonly renderReply: (text: string) => React.ReactNode
}) {
  if (message.status !== 'streaming') return <CompletedTurnSummary message={message} />
  return <LiveTurnSummary message={message} renderReply={renderReply} />
}

function LiveTurnSummary({
  message,
  renderReply
}: React.ComponentProps<typeof TurnActivitySummary>) {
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
