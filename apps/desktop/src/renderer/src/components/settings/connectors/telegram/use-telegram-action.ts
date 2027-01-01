import type { DaemonRuntimeInfo, TelegramConnectorOverview } from '@cowoo/shared'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TelegramRequestError } from '@/lib/telegram-connector-api'
import { applyTelegramMutation, refreshTelegramOverview } from '@/state/telegram-connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { telegramIssueText } from './telegram-copy'

export function useTelegramAction() {
  const { t } = useTranslation()
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState<TelegramRequestError | null>(null)

  async function run(
    action: (daemon: DaemonRuntimeInfo) => Promise<{ overview: TelegramConnectorOverview }>
  ): Promise<boolean> {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || running.current) return false
    running.current = true
    setBusy(true)
    setIssue(null)
    try {
      applyTelegramMutation(daemon, await action(daemon))
      return true
    } catch (error) {
      setIssue(
        error instanceof TelegramRequestError
          ? error
          : new TelegramRequestError('connection_failed')
      )
      void refreshTelegramOverview(daemon)
      return false
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return {
    busy,
    error: issue ? telegramIssueText(t, issue) : null,
    clearError: () => setIssue(null),
    run
  }
}
