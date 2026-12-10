import { engineDisplayName, isThreadArchived, type EngineKind, type Message } from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EngineIcon } from '@/components/agents/EngineLabel'
import { Button } from '@/components/ui/button'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

export function SessionResumeRetry({ message, engine }: { message: Message; engine?: EngineKind }) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const threadArchived = useWorkspaceStore((s) =>
    Object.values(s.threadsByProject).some((list) =>
      list.some((thread) => thread.id === message.threadId && isThreadArchived(thread))
    )
  )
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function retry(fork = false) {
    if (!daemon || pending || threadArchived) return
    setPending(true)
    setError('')
    try {
      await daemonFetch(
        daemon,
        `/api/threads/${message.threadId}/messages/${message.id}/${fork ? 'fork' : 'retry'}`,
        {
          method: 'POST'
        }
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="space-y-2">
      <p className="flex items-baseline gap-1.5">
        {engine && <EngineIcon engine={engine} />}
        <span>
          {t(
            message.resumeFailure === 'busy'
              ? 'workspace.sessionResumeBusy'
              : 'workspace.sessionResumeFailed',
            { engine: engine ? engineDisplayName(engine) : t('agent.genericName') }
          )}
        </span>
      </p>
      <p className="break-words text-xs">{message.content}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={!daemon || pending || threadArchived}
          onClick={() => void retry()}
        >
          {t('workspace.retryTurn')}
        </Button>
        {message.canFork !== false && (
          <Button
            size="sm"
            variant="secondary"
            disabled={!daemon || pending || threadArchived}
            onClick={() => void retry(true)}
          >
            {t('workspace.forkAndContinue')}
          </Button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
