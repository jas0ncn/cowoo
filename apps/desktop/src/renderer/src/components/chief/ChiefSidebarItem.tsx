import { CHIEF_THREAD_ID } from '@cowoo/shared'
import { ArrowUpRight } from 'lucide-react'
import './woo-space.css'
import { useTranslation } from 'react-i18next'
import { UnreadCountBadge, WaitingAlertBadge } from '@/components/sidebar/SidebarStatusBadges'
import { Button } from '@/components/ui/button'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { useThreadInteractionsStore } from '@/state/thread-interactions-store'
import { useThreadUnreadCount } from '@/state/thread-status-hooks'
import { useThreadStatusStore } from '@/state/thread-status-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ChiefAvatar } from './ChiefAvatar'

export function ChiefSidebarItem() {
  const { t } = useTranslation()
  const active = useWorkspaceStore((s) => s.activeThreadId === CHIEF_THREAD_ID)
  const hasExternalSession = useExternalSessionsStore((s) => Boolean(s.activeExternalSession))
  const openChief = useWorkspaceStore((s) => s.openChief)
  const status = useThreadStatusStore((s) => s.byThreadId[CHIEF_THREAD_ID]?.status)
  const awaitingInput = useThreadInteractionsStore((s) =>
    Boolean(s.interactionsByThread[CHIEF_THREAD_ID]?.length)
  )
  const unread = useThreadUnreadCount(CHIEF_THREAD_ID)

  const selected = active && !hasExternalSession
  const running = status === 'running'
  const subtitle = awaitingInput
    ? t('chief.waiting', 'Waiting for your response')
    : running
      ? t('chief.running', 'Woo is working')
      : t('chief.role', 'Your personal assistant')

  return (
    <Button
      variant="ghost"
      aria-current={selected ? 'page' : undefined}
      className="woo-entry group relative mb-4 h-17 w-full min-w-0 justify-start gap-3 px-3 text-foreground hover:bg-transparent"
      onClick={openChief}
    >
      <ChiefAvatar
        className="size-11"
        activity={awaitingInput ? 'waiting' : running ? 'working' : 'idle'}
      />
      <span className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-2 text-base font-semibold tracking-tight">
          {t('chief.name', 'Woo')}
          {awaitingInput ? <WaitingAlertBadge /> : <UnreadCountBadge count={unread} />}
        </span>
        <span className="block truncate text-xs font-normal text-muted-foreground" title={subtitle}>
          {subtitle}
        </span>
      </span>
      <ArrowUpRight
        aria-hidden="true"
        className="text-brand-text opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:transition-all motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5"
      />
    </Button>
  )
}
