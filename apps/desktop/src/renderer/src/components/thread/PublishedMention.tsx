import { isThreadArchived, type Agent } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useThreadHandoffsStore } from '@/state/thread-handoffs-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { AgentMentionLink } from './AgentMentionText'

export function PendingMentionDelivery({
  id,
  threadId
}: {
  readonly id: string
  readonly threadId: string
}) {
  const { t } = useTranslation()
  const busy = useThreadHandoffsStore((s) => s.busyHandoffId === id)
  const reason = useThreadHandoffsStore((s) => s.guardReasonByHandoff[id])
  const threadArchived = useWorkspaceStore((s) =>
    Object.values(s.threadsByProject).some((list) =>
      list.some((item) => item.id === threadId && isThreadArchived(item))
    )
  )
  if (threadArchived) return null

  function respond(approve: boolean) {
    const daemon = useWorkspaceStore.getState().daemon
    const store = useThreadHandoffsStore.getState()
    if (daemon) void (approve ? store.approveHandoff : store.cancelHandoff)(daemon, id)
  }

  return (
    <span
      className="inline-flex flex-wrap items-center gap-1 text-xs text-status-attention"
      title={reason}
    >
      <span>{t('handoff.confirmTitle')}</span>
      <Button size="xs" variant="secondary" disabled={busy} onClick={() => respond(true)}>
        {t('handoff.approve')}
      </Button>
      <Button size="xs" variant="ghost" disabled={busy} onClick={() => respond(false)}>
        {t('handoff.cancel')}
      </Button>
    </span>
  )
}

export function PublishedMention({
  agent,
  name,
  threadId,
  messageId
}: {
  readonly agent?: Agent
  readonly name: string
  readonly threadId: string
  readonly messageId: string
}) {
  const pending = useThreadHandoffsStore((s) =>
    s.handoffsByThread[threadId]?.find(
      (handoff) =>
        handoff.sourceMessageId === messageId &&
        handoff.status === 'pending_confirm' &&
        (agent
          ? handoff.toAgentId === agent.id
          : handoff.title.toLowerCase() === `@${name.toLowerCase()}`)
    )
  )

  return (
    <>
      {agent ? <AgentMentionLink agent={agent} /> : `@${name}`}
      {pending && <PendingMentionDelivery id={pending.id} threadId={threadId} />}
    </>
  )
}
