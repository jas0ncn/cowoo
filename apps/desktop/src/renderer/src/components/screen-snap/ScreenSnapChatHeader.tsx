import { ArrowUpRight, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ScreenSnapRecentSession } from '@cowoo/shared'
import { Button } from '@/components/ui/button'
import { ScreenSnapAgentPicker } from './ScreenSnapAgentPicker'
import type { useScreenSnapThread } from './use-screen-snap-thread'

export function ScreenSnapChatHeader({
  session,
  reply,
  open,
  onOpen,
  sending
}: {
  session: ReturnType<typeof useScreenSnapThread>
  reply?: ScreenSnapRecentSession
  open: boolean
  onOpen(open: boolean): void
  sending: boolean
}) {
  const { t } = useTranslation()
  const api = window.cowooDesktop?.screenSnap
  return (
    <header className="screen-snap-drag grid min-h-10 grid-cols-[2rem_minmax(0,1fr)_2rem] items-center border-b border-border px-2">
      <Button
        className="titlebar-no-drag"
        size="icon-sm"
        variant="ghost"
        title={t('screenSnap.close')}
        aria-label={t('screenSnap.close')}
        onClick={() => void api?.close()}
      >
        <X />
      </Button>
      <div className="flex min-w-0 justify-center">
        <ScreenSnapAgentPicker
          session={session}
          status={reply?.status}
          open={open && !sending}
          onOpen={onOpen}
          centered
        />
      </div>
      <Button
        className="titlebar-no-drag"
        size="icon-sm"
        variant="ghost"
        title={t('screenSnap.openMain')}
        aria-label={t('screenSnap.openMain')}
        disabled={!session.target}
        onClick={() => void session.openMain()}
      >
        <ArrowUpRight />
      </Button>
    </header>
  )
}
