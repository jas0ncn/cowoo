import type { ConnectorProviderOverview } from '@cowoo/shared'
import { Settings2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import {
  cancelConnectorAuthSession,
  connectConnectorBotManually,
  deleteConnectorBot,
  recheckConnectorBot,
  refreshConnectorAuthSession,
  startConnectorAuthSession,
  updateConnectorBot,
  updateConnectorSettings
} from '@/lib/daemon-client'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SettingsGroup, SettingsRow } from '../SettingsGroup'
import { ConnectorAllowlistCard } from './ConnectorAllowlistCard'
import { ConnectorManualForm } from './ConnectorManualForm'
import { ConnectorMissingScopesBanner } from './ConnectorMissingScopesBanner'
import { ConnectorQrPanel } from './ConnectorQrPanel'
import { FeishuDefaultBotRow } from './FeishuDefaultBotRow'

export function FeishuConnectorPanel({
  overview
}: {
  readonly overview: ConnectorProviderOverview
}) {
  const { t } = useTranslation()
  const authSessions = useConnectorsStore((s) => s.authSessions)
  const pairing = useConnectorsStore((s) => s.pairingByProvider.feishu ?? null)
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [manualOpen, setManualOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const bot = overview.defaultBot
  const activeSession = activeSessionId ? (authSessions[activeSessionId] ?? null) : null
  const regionLabel =
    bot?.domain === 'lark'
      ? t('connectors.regionLark', 'Lark Global')
      : t('connectors.regionFeishu', 'Feishu CN')

  const startQr = async (existingAppId?: string | null) => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    setError(null)
    try {
      const { session } = await startConnectorAuthSession(daemon, 'feishu', {
        scope: 'global',
        existingAppId: existingAppId ?? null
      })
      useConnectorsStore.getState().applyAuthSession(session)
      setActiveSessionId(session.sessionId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const refreshQr = async () => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !activeSessionId) return
    setBusy(true)
    try {
      const { session } = await refreshConnectorAuthSession(daemon, 'feishu', activeSessionId)
      useConnectorsStore.getState().applyAuthSession(session)
    } finally {
      setBusy(false)
    }
  }

  const submitManual = async (input: {
    appId: string
    appSecret: string
    domain: 'feishu' | 'lark'
  }) => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    setError(null)
    try {
      await connectConnectorBotManually(daemon, 'feishu', { scope: 'global', ...input })
      if (activeSessionId) {
        await cancelConnectorAuthSession(daemon, 'feishu', activeSessionId).catch(() => undefined)
        setActiveSessionId(null)
      }
      setManualOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const statusBadge = bot && (
    <Badge
      variant={
        bot.status === 'connected' ? 'ready' : bot.status === 'error' ? 'destructive' : 'neutral'
      }
    >
      <span className="size-1.5 rounded-full bg-current" />
      {bot.status === 'connected'
        ? `${t('connectors.connected', 'Connected')} · ${regionLabel}`
        : t(`connectors.status_${bot.status}`, bot.status)}
    </Badge>
  )
  const qrActive = Boolean(activeSession && activeSession.status !== 'completed')

  return (
    <>
      <SettingsGroup title={t('connectors.feishuName', 'Feishu / Lark')} status={statusBadge}>
        <FeishuDefaultBotRow
          bot={bot}
          hasActiveQr={qrActive}
          busy={busy}
          onStartQr={(appId) => void startQr(appId)}
          onDisconnect={(botId) => {
            const daemon = useWorkspaceStore.getState().daemon
            if (daemon) void deleteConnectorBot(daemon, 'feishu', botId)
          }}
          onToggleEnabled={(botId, enabled) => {
            const daemon = useWorkspaceStore.getState().daemon
            if (daemon) void updateConnectorBot(daemon, 'feishu', botId, { enabled })
          }}
        />

        {activeSession && qrActive && (
          <div className="py-3">
            <ConnectorQrPanel
              status={activeSession.status}
              qrUrl={activeSession.qrUrl}
              expiresAt={activeSession.expiresAt}
              errorMessage={activeSession.errorMessage}
              title={t('connectors.connectFeishuTitle', 'Connect with Feishu QR')}
              description={t(
                'connectors.connectFeishuDesc',
                'Scan with Feishu / Lark mobile to create your Bot, enable WebSocket, and pair your account in one step.'
              )}
              busy={busy}
              onRefresh={() => void refreshQr()}
              onOpenManual={() => setManualOpen(true)}
            />
          </div>
        )}

        {bot && bot.missingRequiredScopes.length > 0 && (
          <div className="py-3">
            <ConnectorMissingScopesBanner
              bot={bot}
              busy={busy}
              onRecheck={() => {
                const daemon = useWorkspaceStore.getState().daemon
                if (!daemon) return
                setBusy(true)
                void recheckConnectorBot(daemon, 'feishu', bot.id).finally(() => setBusy(false))
              }}
            />
          </div>
        )}

        <SettingsRow
          label={t('connectors.mentionFreeTitle', 'Mention-free group replies')}
          description={t(
            'connectors.mentionFreeDesc',
            'Allows replying in synced groups without @Bot. May require workspace admin approval.'
          )}
          control={
            <Switch
              aria-label={t('connectors.mentionFreeTitle', 'Mention-free group replies')}
              checked={overview.settings.mentionFreeGroupReplies}
              onCheckedChange={(checked) => {
                const daemon = useWorkspaceStore.getState().daemon
                if (daemon)
                  void updateConnectorSettings(daemon, 'feishu', {
                    mentionFreeGroupReplies: checked
                  })
              }}
            />
          }
        />

        <div>
          <SettingsRow
            label={t('connectors.manualCredentials', 'Manual credentials')}
            description={t(
              'connectors.manualCredentialsDesc',
              'Enter an App ID and App Secret for an app your IT team created.'
            )}
            control={
              <Button
                type="button"
                size="icon-sm"
                variant={manualOpen ? 'secondary' : 'ghost'}
                aria-expanded={manualOpen}
                aria-label={t('connectors.manualCredentials', 'Manual credentials')}
                title={t('connectors.manualCredentials', 'Manual credentials')}
                onClick={() => setManualOpen((prev) => !prev)}
              >
                <Settings2 className="size-4" />
              </Button>
            }
          />
          {manualOpen && (
            <div className="pb-3">
              <ConnectorManualForm busy={busy} error={error} onSubmit={submitManual} />
            </div>
          )}
        </div>
      </SettingsGroup>

      <ConnectorAllowlistCard
        provider="feishu"
        allowlist={overview.allowlist}
        pairing={pairing}
        hasDefaultBot={Boolean(bot)}
      />
    </>
  )
}
