import type { Agent } from '@cowoo/shared'
import { ChevronDown, ChevronRight, Plug, QrCode } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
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

export function AgentConnectorDisclosure({
  agent,
  currentProjectId
}: {
  readonly agent: Agent
  readonly currentProjectId: string
}) {
  const { t } = useTranslation()
  const projects = useWorkspaceStore((s) => s.projects)
  const feishu = useConnectorsStore((s) => s.providers.feishu)
  const authSessions = useConnectorsStore((s) => s.authSessions)
  const [open, setOpen] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [defaultProjectId, setDefaultProjectId] = useState<string>(currentProjectId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const bot = feishu?.agentBots.find((b) => b.agentId === agent.id) ?? null
  const activeSession = sessionId ? (authSessions[sessionId] ?? null) : null
  const isGlobalAgent = agent.scope === 'global'

  useEffect(() => {
    if (!open) return
    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, manualOpen, activeSession?.status, activeSession?.qrUrl])

  const startQr = async () => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    setError(null)
    try {
      const { session } = await startConnectorAuthSession(daemon, 'feishu', {
        scope: 'agent',
        agentId: agent.id,
        defaultProjectId: isGlobalAgent ? defaultProjectId : null,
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
    <div ref={panelRef} className="rounded-xl border border-border bg-muted/15">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs transition hover:bg-accent/50"
      >
        <span className="inline-flex items-center gap-2 font-medium text-foreground">
          <Plug className="size-3.5 text-muted-foreground" />
          {t('settings.connectorsNav', 'Connectors')}
        </span>
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          {bot ? (
            <>
              <span className="size-1.5 rounded-full bg-status-ready" />
              <span>
                {t('connectors.feishuShort', 'Feishu')} · {t('connectors.connected', 'Connected')}
              </span>
            </>
          ) : (
            <span>{t('connectors.none', 'None')}</span>
          )}
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-border p-3">
          {isGlobalAgent && (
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
                    })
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

          {bot ? (
            <AgentConnectedBotCard
              bot={bot}
              busy={busy}
              onDisconnect={() => {
                const daemon = useWorkspaceStore.getState().daemon
                if (daemon) void deleteConnectorBot(daemon, 'feishu', bot.id)
              }}
              onRecheck={() => {
                const daemon = useWorkspaceStore.getState().daemon
                if (daemon) void recheckConnectorBot(daemon, 'feishu', bot.id)
              }}
            />
          ) : (
            <div className="space-y-2.5">
              {activeSession && activeSession.status !== 'completed' ? (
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
                    if (daemon && sessionId)
                      void refreshConnectorAuthSession(daemon, 'feishu', sessionId)
                  }}
                />
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button type="button" size="xs" disabled={busy} onClick={() => void startQr()}>
                    <QrCode className="size-3.5" />
                    {t('connectors.connectWithQr', 'Connect with Feishu QR')}
                  </Button>
                  <button
                    type="button"
                    onClick={() => setManualOpen((prev) => !prev)}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    {t('connectors.manualCredentials', 'Manual credentials')}
                  </button>
                </div>
              )}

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
                        defaultProjectId: isGlobalAgent ? defaultProjectId : null,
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
              {error && !manualOpen && <p className="text-xs text-destructive">{error}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
