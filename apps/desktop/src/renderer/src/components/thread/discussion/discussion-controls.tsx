import { isThreadArchived, type ThreadDiscussion } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Square } from 'lucide-react'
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
    <span className={'shrink-0 rounded-full px-2 py-0.5 text-[11px] ' + badge.badgeClass}>
      {badge.label}
    </span>
  )
}
export function DiscussionDuration({ d }: { d: ThreadDiscussion }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (d.closedAt != null) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [d.closedAt])
  return <>{formatDuration((d.closedAt ?? now) - d.createdAt)}</>
}
export function DiscussionAction({
  d,
  approve = false
}: {
  d: ThreadDiscussion
  approve?: boolean
}) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const busy = useThreadDiscussionsStore((s) => s.busyDiscussionId === d.id)
  if (d.status === 'closed') return null
  return (
    <Button
      variant={approve ? 'default' : 'ghost'}
      size="xs"
      disabled={!daemon || busy}
      className={approve ? '' : 'text-muted-foreground hover:text-destructive'}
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
      {t(approve ? 'discussion.approveContinue' : 'discussion.stopAction')}
    </Button>
  )
}
