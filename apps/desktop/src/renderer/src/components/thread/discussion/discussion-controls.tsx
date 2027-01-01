import { isThreadArchived, type ThreadDiscussion } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Square } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore } from '@/state/workspace-store'
import { useThreadDiscussionsStore } from '@/state/thread-discussions-store'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { statusMeta } from './discussion-activity'
import { formatDuration } from '../step-summary-formatter'
import { useState, useEffect } from 'react'

export function useArchivedTask(projectId: string, threadId: string) {
  return useWorkspaceStore((s) => {
    const thread = s.threadsByProject[projectId]?.find((item) => item.id === threadId)
    return !thread || isThreadArchived(thread)
  })
}
export function openDiscussion(projectId: string, d: ThreadDiscussion, focusMessageId?: string) {
  useUiShellStore.getState().openTool({
    kind: 'discussion',
    threadId: d.threadId,
    projectId,
    discussionId: d.id,
    topic: d.topic,
    focusMessageId
  })
}
export function DiscussionStatus({ d }: { d: ThreadDiscussion }) {
  const { t } = useTranslation()
  const live = useThreadMessagesStore(
    (s) =>
      d.status === 'open' &&
      Boolean(
        s.messagesByThread[d.threadId]?.some(
          (m) =>
            m.status === 'streaming' && d.participants.some((p) => p.agentId === m.senderAgentId)
        )
      )
  )
  const badge = statusMeta(d, live, t)
  return (
    <span
      className={cn(
        'shrink-0 rounded-full px-2 py-0.5 text-[11px] whitespace-nowrap font-medium',
        badge.badgeClass
      )}
    >
      {badge.label}
    </span>
  )
}
export function DiscussionDuration({
  d,
  messageCountLabel
}: {
  d: ThreadDiscussion
  messageCountLabel?: string
}) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (d.closedAt != null) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [d.closedAt])
  const duration = formatDuration((d.closedAt ?? now) - d.createdAt)
  if (!messageCountLabel) return duration
  const stats = `${messageCountLabel} · ${duration}`
  return (
    <span
      className="min-w-7 flex-1 truncate text-[11px] tabular-nums text-muted-foreground"
      title={stats}
    >
      {stats}
    </span>
  )
}
export function DiscussionAction({
  d,
  compact = false,
  approve = false
}: {
  d: ThreadDiscussion
  compact?: boolean
  approve?: boolean
}) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const busy = useThreadDiscussionsStore((s) => s.busyDiscussionId === d.id)
  if (d.status === 'closed') return null
  const label = t(approve ? 'discussion.approveContinue' : 'discussion.stopAction')
  return (
    <Button
      title={compact ? label : undefined}
      variant={approve ? 'default' : 'ghost'}
      size="xs"
      disabled={!daemon || busy}
      className={cn(
        !approve && 'text-muted-foreground hover:text-destructive',
        compact && 'min-w-0 shrink gap-1 px-1.5 hover:bg-foreground/8'
      )}
      onClick={() => {
        if (!daemon) return
        const store = useThreadDiscussionsStore.getState()
        void (approve ? store.approveDiscussion : store.forceCloseDiscussion)(
          daemon,
          d.threadId,
          d.id
        )
      }}
    >
      {!approve && <Square className="size-2.5 fill-current" />}
      {compact ? <span className="truncate">{label}</span> : label}
    </Button>
  )
}
