import { isThreadArchived, type Thread } from '@cowoo/shared'
import { Archive, LoaderCircle, MessageSquareDot, MessageSquare, Pin } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useUnreadCompletion } from '@/state/thread-read-state'
import { useThreadInteractionsStore } from '@/state/thread-interactions-store'
import { useThreadHandoffsStore } from '@/state/thread-handoffs-store'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function useThreadRowStatus(thread: Thread) {
  const { t } = useTranslation()
  const isArchived = isThreadArchived(thread)
  const unread = useUnreadCompletion(thread.id, thread.lastCompletedAt)
  const awaitingReply = useThreadInteractionsStore((s) =>
    Boolean(s.interactionsByThread[thread.id]?.length)
  )
  const hasQueuedTurns = useThreadMessagesStore((s) => Boolean(s.queueByThread[thread.id]?.length))
  const hasPendingHandoff = useThreadHandoffsStore((s) =>
    Boolean(
      s.handoffsByThread[thread.id]?.some(
        (h) => h.status === 'pending_confirm' || h.status === 'queued'
      )
    )
  )
  const pendingConfirmHandoff = useThreadHandoffsStore((s) =>
    Boolean(s.handoffsByThread[thread.id]?.some((h) => h.status === 'pending_confirm'))
  )
  useEffect(() => {
    const daemon = useWorkspaceStore.getState().daemon
    if (daemon && !isArchived && thread.status === 'running')
      void useThreadInteractionsStore.getState().loadInteractions(daemon, thread.id)
  }, [thread.id, thread.status, isArchived])

  if (isArchived) {
    return {
      RowIcon: Archive,
      running: false,
      waiting: false,
      highlight: false,
      iconLabel: undefined,
      isBusy: false,
      isArchived: true
    }
  }

  const waiting = awaitingReply || pendingConfirmHandoff || thread.status === 'paused_guard'
  const running = thread.status === 'running' && !waiting
  const highlight = waiting || (!running && unread)
  const isBusy = running || waiting || hasQueuedTurns || hasPendingHandoff
  const RowIcon = running
    ? LoaderCircle
    : highlight
      ? MessageSquareDot
      : thread.pinned
        ? Pin
        : MessageSquare
  const iconLabel = waiting
    ? t('sidebar.waitingForReply')
    : running
      ? t('workspace.running')
      : highlight
        ? t('sidebar.unreadReply')
        : undefined
  return { RowIcon, running, waiting, highlight, iconLabel, isBusy, isArchived: false }
}
