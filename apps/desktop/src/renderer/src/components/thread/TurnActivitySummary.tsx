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
  const { t } = useTranslation()
  const live = message.status === 'streaming'
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!live) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [live])

  const duration = formatDuration(
    (live ? now : (message.completedAt ?? message.createdAt)) - message.createdAt
  )
  if (live)
    return (
      <ExecutionTraceFold
        messageId={message.id}
        steps={message.steps}
        duration={duration}
        renderReply={renderReply}
      />
    )
  if (!message.turnAnchor && !message.activity) return null

  const summary = message.activity ? formatTurnActivity(message.activity, t) : ''
  return (
    <div className="text-[13px] text-muted-foreground tabular-nums">
      {[summary, duration].filter(Boolean).join(' · ')}
    </div>
  )
}
