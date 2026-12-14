import { CHIEF_THREAD_ID } from '@cowoo/shared'
import { Loader2, Settings2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { UnreadCountBadge, WaitingAlertBadge } from '@/components/sidebar/SidebarStatusBadges'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { useThreadInteractionsStore } from '@/state/thread-interactions-store'
import { useThreadUnreadCount } from '@/state/thread-status-hooks'
import { useThreadStatusStore } from '@/state/thread-status-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ChiefAvatar } from './ChiefAvatar'

export function ChiefSidebarItem() {
  const { t } = useTranslation()
  const active = useWorkspaceStore((s) => s.activeThreadId === CHIEF_THREAD_ID)
  const hasExternalSession = useExternalSessionsStore((s) => Boolean(s.activeExternalSession))
  const openChief = useWorkspaceStore((s) => s.openChief)
  const openSettings = useUiShellStore((s) => s.openSettings)
  const status = useThreadStatusStore((s) => s.byThreadId[CHIEF_THREAD_ID]?.status)
  const awaitingInput = useThreadInteractionsStore((s) =>
    Boolean(s.interactionsByThread[CHIEF_THREAD_ID]?.length)
  )
  const unread = useThreadUnreadCount(CHIEF_THREAD_ID)

  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        aria-current={active && !hasExternalSession ? 'page' : undefined}
        className={cn(
          'h-8 min-w-0 flex-1 justify-start gap-2 px-2.5',
          active && !hasExternalSession && 'bg-brand-soft text-brand-text'
        )}
        onClick={openChief}
      >
        <ChiefAvatar className="size-5" />
        <span className="min-w-0 flex-1 truncate text-left">{t('chief.name', 'Chief')}</span>
        {awaitingInput ? (
          <WaitingAlertBadge label={t('chief.waiting', 'Waiting for your response')} />
        ) : status === 'running' ? (
          <Loader2 aria-label={t('chief.running', 'Chief is working')} className="animate-spin" />
        ) : (
          <UnreadCountBadge count={unread} />
        )}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t('chief.settingsTitle', 'Chief Agent')}
        title={t('chief.settingsTitle', 'Chief Agent')}
        onClick={() => openSettings('chief')}
      >
        <Settings2 />
      </Button>
    </div>
  )
}
