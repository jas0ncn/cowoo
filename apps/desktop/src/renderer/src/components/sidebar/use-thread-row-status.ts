import type { Thread } from '@cowoo/shared'
import { LoaderCircle, MessageSquareDot, MessageSquare, Pin } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useUnreadCompletion } from '@/state/thread-read-state'
import { useThreadInteractionsStore } from '@/state/thread-interactions-store'
import { useThreadHandoffsStore } from '@/state/thread-handoffs-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function useThreadRowStatus(thread: Thread) {
  const { t } = useTranslation()
  const unread = useUnreadCompletion(thread.id, thread.lastCompletedAt)
  const awaitingReply = useThreadInteractionsStore((s) =>
    Boolean(s.interactionsByThread[thread.id]?.length)
  )
  const pendingHandoff = useThreadHandoffsStore((s) =>
    s.handoffsByThread[thread.id]?.some((h) => h.status === 'pending_confirm')
  )
  const waiting = awaitingReply || pendingHandoff || thread.status === 'paused_guard'
  const running = thread.status === 'running' && !waiting
  const highlight = waiting || (!running && unread)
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
  useEffect(() => {
    const daemon = useWorkspaceStore.getState().daemon
    if (daemon && thread.status === 'running')
      void useThreadInteractionsStore.getState().loadInteractions(daemon, thread.id)
  }, [thread.id, thread.status])
  return { RowIcon, running, waiting, highlight, iconLabel }
}
