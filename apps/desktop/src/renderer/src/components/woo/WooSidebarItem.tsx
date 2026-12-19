import { usePlans } from './planner/plan-client'
import { WOO_THREAD_ID } from '@cowoo/shared'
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
import { WooAvatar } from './WooAvatar'

export function WooSidebarItem() {
  const { t } = useTranslation()
  const active = useWorkspaceStore((s) => s.activeThreadId === WOO_THREAD_ID)
  const hasExternalSession = useExternalSessionsStore((s) => Boolean(s.activeExternalSession))
  const openWoo = useWorkspaceStore((s) => s.openWoo)
  const status = useThreadStatusStore((s) => s.byThreadId[WOO_THREAD_ID]?.status)
  const awaitingInput = useThreadInteractionsStore((s) =>
    Boolean(s.interactionsByThread[WOO_THREAD_ID]?.length)
  )
  const attention = usePlans((s) => s.unread.length > 0)
  const unread = useThreadUnreadCount(WOO_THREAD_ID)

  const selected = active && !hasExternalSession
  const running = status === 'running'
  const subtitle = awaitingInput
    ? t('woo.waiting', 'Waiting for your response')
    : running
      ? t('woo.running', 'Woo is working')
      : t('woo.role', 'Your personal assistant')

  return (
    <Button
      variant="ghost"
      aria-current={selected ? 'page' : undefined}
      className="woo-entry group relative mb-4 h-17 w-full min-w-0 justify-start gap-3 px-3 text-foreground hover:bg-transparent"
      onClick={openWoo}
    >
      <WooAvatar
        className={attention ? 'size-11 woo-attention' : 'size-11'}
        activity={awaitingInput ? 'waiting' : running ? 'working' : 'idle'}
      />
      <span className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-2 text-base font-semibold tracking-tight">
          {t('woo.name', 'Woo')}
          {attention && <span className="size-1.5 rounded-full bg-amber-400" />}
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
