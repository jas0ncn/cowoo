import { isThreadArchived, type Thread } from '@cowoo/shared'
import {
  Archive,
  CircleAlert,
  LoaderCircle,
  MessageSquare,
  MessageSquareDot,
  Pin
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useThreadHandoffsStore } from '@/state/thread-handoffs-store'
import { useThreadInteractionsStore } from '@/state/thread-interactions-store'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useThreadUnreadCount } from '@/state/thread-status-hooks'
import { isThreadWaiting } from '@/state/thread-status-selectors'
import { useThreadStatusStore } from '@/state/thread-status-store'

export function useThreadRowStatus(thread: Thread) {
  const { t } = useTranslation()
  const isArchived = isThreadArchived(thread)
  const entry = useThreadStatusStore((state) => state.byThreadId[thread.id])
  const interactions = useThreadInteractionsStore((state) => state.interactionsByThread[thread.id])
  const handoffs = useThreadHandoffsStore((state) => state.handoffsByThread[thread.id])
  const hasQueuedTurns = useThreadMessagesStore((state) =>
    Boolean(state.queueByThread[thread.id]?.length)
  )
  const unreadCount = useThreadUnreadCount(isArchived ? null : thread.id)

  if (isArchived) {
    return {
      RowIcon: Archive,
      running: false,
      waiting: false,
      unreadCount: 0,
      waitingSummary: undefined,
      iconLabel: undefined,
      isBusy: false,
      isArchived: true
    }
  }

  const status = entry?.status ?? thread.status
  const waiting = isThreadWaiting(entry, interactions, handoffs, status)
  const running = status === 'running' && !waiting
  const hasUnread = unreadCount > 0
  const hasQueuedOrPendingHandoff =
    (entry?.pendingConfirmHandoffIds.length ?? 0) > 0 ||
    Boolean(handoffs?.some((item) => item.status === 'pending_confirm' || item.status === 'queued'))
  const isBusy = running || waiting || hasQueuedTurns || hasQueuedOrPendingHandoff

  const RowIcon = waiting
    ? CircleAlert
    : running
      ? LoaderCircle
      : thread.pinned
        ? Pin
        : hasUnread
          ? MessageSquareDot
          : MessageSquare

  const firstInteraction = interactions?.[0]
  let waitingSummary: string | undefined
  if (waiting) {
    if (firstInteraction?.kind === 'approval') {
      waitingSummary = firstInteraction.title
        ? t('sidebar.waitingApprovalAction', { title: firstInteraction.title })
        : t('sidebar.waitingApproval', 'Waiting for approval')
    } else if (firstInteraction?.kind === 'ask_user') {
      waitingSummary = t('sidebar.waitingForReply', 'Waiting for your reply')
    } else if (
      status === 'paused_guard' ||
      (entry?.pendingConfirmHandoffIds.length ?? 0) > 0 ||
      handoffs?.some((item) => item.status === 'pending_confirm')
    ) {
      waitingSummary = t('sidebar.waitingGuardPaused', 'Waiting · guard paused')
    } else {
      waitingSummary = t('sidebar.waitingForConfirmation', 'Waiting for confirmation')
    }
  }

  const iconLabel = waiting
    ? (waitingSummary ?? t('sidebar.waitingForConfirmation', 'Waiting for confirmation'))
    : running
      ? t('workspace.running')
      : hasUnread
        ? t('sidebar.unreadCountLabel', { count: unreadCount })
        : undefined

  return {
    RowIcon,
    running,
    waiting,
    unreadCount,
    waitingSummary,
    iconLabel,
    isBusy,
    isArchived: false
  }
}
