import type { Agent } from '@cowoo/shared'
import { QrCode } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConnectorManualForm } from '@/components/settings/connectors/ConnectorManualForm'
import { ConnectorQrPanel } from '@/components/settings/connectors/ConnectorQrPanel'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  connectConnectorBotManually,
  deleteConnectorBot,
  recheckConnectorBot,
  refreshConnectorAuthSession,
  startConnectorAuthSession,
  updateConnectorBot
} from '@/lib/daemon-client'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { AgentConnectedBotCard } from './AgentConnectedBotCard'
import { AgentConnectorEmptyState } from './AgentConnectorEmptyState'

export function AgentConnectorPanel({
  agent,
  currentProjectId,
  onContentResize,
  variant = 'compact'
}: {
  readonly agent: Agent
  readonly currentProjectId: string
  readonly onContentResize?: () => void
  readonly variant?: 'compact' | 'page'
}) {
  const { t } = useTranslation()
  const projects = useWorkspaceStore((s) => s.projects)
  const feishu = useConnectorsStore((s) => s.providers.feishu)
  const authSessions = useConnectorsStore((s) => s.authSessions)
  const [manualOpen, setManualOpen] = useState(false)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [defaultProjectId, setDefaultProjectId] = useState<string>(currentProjectId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const bot = feishu?.agentBots.find((b) => b.agentId === agent.id) ?? null
  const activeSession = sessionId ? (authSessions[sessionId] ?? null) : null
  const qrActive = Boolean(activeSession && activeSession.status !== 'completed')
  const isGlobalAgent = agent.scope === 'global'

  useEffect(() => {
    onContentResize?.()
  }, [onContentResize, manualOpen, activeSession?.status, activeSession?.qrUrl])

  const startQr = async () => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    setError(null)
    try {
      const { session } = await startConnectorAuthSession(daemon, 'feishu', {
        scope: 'agent',
        agentId: agent.id,
        defaultProjectId: isGlobalAgent ? defaultProjectId || null : null,
        existingAppId: bot?.externalAppId ?? null
      })
      useConnectorsStore.getState().applyAuthSession(session)
      setSessionId(session.sessionId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      {isGlobalAgent && projects.length > 0 && (
        <label className="block space-y-1 text-xs text-muted-foreground">
          <span>{t('connectors.defaultDirectProject', 'Default Direct-Chat Project')}</span>
          <Select
            value={bot?.defaultProjectId ?? defaultProjectId}
            onValueChange={(nextProjectId) => {
              setDefaultProjectId(nextProjectId)
              const daemon = useWorkspaceStore.getState().daemon
              if (daemon && bot) {
                void updateConnectorBot(daemon, 'feishu', bot.id, {
                  defaultProjectId: nextProjectId
                }).catch((err: Error) => setError(err.message))
              }
            }}
          >
            <SelectTrigger className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      )}

      {bot && (
        <AgentConnectedBotCard
          bot={bot}
          agentName={agent.name}
          archived={agent.archivedAt != null}
          onReauthorize={() => void startQr()}
          onToggleEnabled={(enabled) => {
            const daemon = useWorkspaceStore.getState().daemon
            if (daemon)
              void updateConnectorBot(daemon, 'feishu', bot.id, { enabled }).catch((err: Error) =>
                setError(err.message)
              )
          }}
          busy={busy}
          onDisconnect={() => {
            const daemon = useWorkspaceStore.getState().daemon
            if (daemon)
              void deleteConnectorBot(daemon, 'feishu', bot.id).catch((err: Error) =>
                setError(err.message)
              )
          }}
          onRecheck={() => {
            const daemon = useWorkspaceStore.getState().daemon
            if (daemon)
              void recheckConnectorBot(daemon, 'feishu', bot.id).catch((err: Error) =>
                setError(err.message)
              )
          }}
        />
      )}
      {activeSession && qrActive && (
        <ConnectorQrPanel
          compact
          status={activeSession.status}
          qrUrl={activeSession.qrUrl}
          expiresAt={activeSession.expiresAt}
          errorMessage={activeSession.errorMessage}
          title={t('connectors.connectAgentQrTitle', {
            name: agent.name,
            defaultValue: 'Connect Feishu Bot for @{{name}}'
          })}
          description={t(
            'connectors.connectFeishuDesc',
            'Scan with Feishu / Lark mobile to create your Bot, enable WebSocket, and pair your account in one step.'
          )}
          busy={busy}
          onRefresh={() => {
            const daemon = useWorkspaceStore.getState().daemon
            if (daemon && sessionId) {
              void refreshConnectorAuthSession(daemon, 'feishu', sessionId)
                .then(({ session }) => useConnectorsStore.getState().applyAuthSession(session))
                .catch((err: Error) => setError(err.message))
            }
          }}
        />
      )}
      {!bot && (
        <div className="space-y-2.5">
          {!qrActive &&
            (variant === 'page' ? (
              <AgentConnectorEmptyState
                agentName={agent.name}
                busy={busy}
                manualOpen={manualOpen}
                onConnect={() => void startQr()}
                onToggleManual={() => setManualOpen((prev) => !prev)}
              />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button type="button" size="xs" disabled={busy} onClick={() => void startQr()}>
                  <QrCode className="size-3.5" />
                  {t('connectors.createViaQr', 'Create via QR')}
                </Button>
                <button
                  type="button"
                  onClick={() => setManualOpen((prev) => !prev)}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  {t('connectors.manualCredentials', 'Manual credentials')}
                </button>
              </div>
            ))}

          {manualOpen && (
            <ConnectorManualForm
              busy={busy}
              error={error}
              onSubmit={async (creds) => {
                const daemon = useWorkspaceStore.getState().daemon
                if (!daemon) return
                setBusy(true)
                setError(null)
                try {
                  await connectConnectorBotManually(daemon, 'feishu', {
                    scope: 'agent',
                    agentId: agent.id,
                    defaultProjectId: isGlobalAgent ? defaultProjectId || null : null,
                    ...creds
                  })
                  setManualOpen(false)
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err))
                } finally {
                  setBusy(false)
                }
              }}
            />
          )}
        </div>
      )}
      {error && (!manualOpen || bot) && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
