import { useState } from 'react'
import {
  cancelConnectorAuthSession,
  connectConnectorBotManually,
  refreshConnectorAuthSession,
  startConnectorAuthSession,
  startConnectorPairing
} from '@/lib/daemon-client'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function useFeishuWooBotActions() {
  const activeSession = useConnectorsStore((s) =>
    Object.values(s.authSessions).findLast(
      (session) => session.provider === 'feishu' && session.scope === 'global'
    )
  )
  const activeSessionId = activeSession?.sessionId
  const [manualOpen, setManualOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (
    action: (
      daemon: NonNullable<ReturnType<typeof useWorkspaceStore.getState>['daemon']>
    ) => Promise<unknown>
  ) => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    setError(null)
    try {
      await action(daemon)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const startQr = (existingAppId?: string | null, onStarted?: () => void) =>
    run(async (daemon) => {
      const { session } = await startConnectorAuthSession(daemon, 'feishu', {
        scope: 'global',
        existingAppId: existingAppId ?? null
      })
      const store = useConnectorsStore.getState()
      if (!store.authSessions[session.sessionId]) store.applyAuthSession(session)
      onStarted?.()
    })

  const refreshQr = () =>
    run(async (daemon) => {
      if (!activeSessionId) return
      const { session } = await refreshConnectorAuthSession(daemon, 'feishu', activeSessionId)
      useConnectorsStore.getState().applyAuthSession(session)
    })

  const submitManual = (input: { appId: string; appSecret: string; domain: 'feishu' | 'lark' }) =>
    run(async (daemon) => {
      await connectConnectorBotManually(daemon, 'feishu', { scope: 'global', ...input })
      if (activeSessionId) {
        await cancelConnectorAuthSession(daemon, 'feishu', activeSessionId).catch(() => undefined)
        useConnectorsStore.getState().removeAuthSession(activeSessionId)
      }
      setManualOpen(false)
    })

  const startPairing = () =>
    run(async (daemon) => {
      const { pairing } = await startConnectorPairing(daemon, 'feishu')
      useConnectorsStore.getState().applyPairing('feishu', pairing)
    })
  return {
    busy,
    error,
    activeSession,
    activeSessionId,
    run,
    manualOpen,
    setManualOpen,
    startQr,
    refreshQr,
    submitManual,
    startPairing
  }
}
