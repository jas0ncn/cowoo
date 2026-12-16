import { ArrowUpRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isRecentScreenSnapReply, type ScreenSnapRecentSession } from '@cowoo/shared'
import { Button } from '@/components/ui/button'
import { ScreenSnapStatusAvatar } from './ScreenSnapStatusAvatar'

export function ScreenSnapRecallBar({ session }: { session?: ScreenSnapRecentSession }) {
  const { t } = useTranslation()
  const api = window.cowooDesktop?.screenSnap
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [])
  if (!session || !isRecentScreenSnapReply(session, now)) return null
  const status =
    session.status === 'working'
      ? 'recallWorking'
      : session.status === 'waiting'
        ? 'replyStatusWaiting'
        : 'recallReplied'
  return (
    <div className="flex items-center gap-2 border-t border-border px-3 py-1.5 text-xs">
      <ScreenSnapStatusAvatar session={session} />
      <span className="min-w-0 flex-1 truncate">
        {session.agentName}{' '}
        <span className="text-muted-foreground">· {t(`screenSnap.${status}`)}</span>
      </span>
      <Button
        size="xs"
        variant="secondary"
        className="shrink-0"
        onClick={() => void api?.recallSession(session.threadId)}
      >
        {t('screenSnap.expandWindow')}
        <ArrowUpRight />
      </Button>
    </div>
  )
}
