import { Button } from '@/components/ui/button'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'
import { Square } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
interface MessageTurnStatusProps {
  readonly threadId: string
  readonly messageId: string
  readonly agentName: string
}

export function MessageTurnStatus({ threadId, messageId, agentName }: MessageTurnStatusProps) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [stopping, setStopping] = useState(false)
  const [failed, setFailed] = useState(false)
  async function stop() {
    if (!daemon || stopping) return
    setStopping(true)
    setFailed(false)
    try {
      await daemonFetch(daemon, `/api/threads/${threadId}/messages/${messageId}/abort`, {
        method: 'POST'
      })
    } catch {
      setFailed(true)
    } finally {
      setStopping(false)
    }
  }
  return (
    <span className="ml-auto flex min-w-0 shrink-0 max-w-[50%] items-center gap-1.5 text-xs">
      {failed && (
        <span
          role="alert"
          className="truncate text-destructive"
          title={t('workspace.stopTurnFailed')}
        >
          {t('workspace.stopTurnFailed')}
        </span>
      )}
      <Button
        variant="ghost"
        size="xs"
        className="hover:bg-destructive/10 hover:text-destructive"
        disabled={!daemon || stopping}
        onClick={() => void stop()}
        title={t('workspace.stopTurn', { name: agentName })}
        aria-label={t('workspace.stopTurn', { name: agentName })}
      >
        <Square aria-hidden="true" className="size-2.5 fill-current" />
        {t('workspace.stop', 'Stop')}
      </Button>
    </span>
  )
}
