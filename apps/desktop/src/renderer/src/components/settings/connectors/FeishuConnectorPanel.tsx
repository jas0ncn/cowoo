import type { ConnectorProviderOverview } from '@cowoo/shared'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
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
import { ConnectorAllowlistCard } from './ConnectorAllowlistCard'
import { ConnectorManualForm } from './ConnectorManualForm'
import { ConnectorMissingScopesBanner } from './ConnectorMissingScopesBanner'
import { ConnectorQrPanel } from './ConnectorQrPanel'
import { FeishuDefaultBotRow } from './FeishuDefaultBotRow'
import { FeishuGlyph } from './FeishuGlyph'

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

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <FeishuGlyph className="text-brand-text" />
          <span>{t('connectors.feishuName', 'Feishu / Lark')}</span>
        </div>
        {bot && (
          <Badge
            variant={
              bot.status === 'connected'
                ? 'ready'
                : bot.status === 'error'
                  ? 'destructive'
                  : 'neutral'
            }
          >
            <span className="size-1.5 rounded-full bg-current" />
            {bot.status === 'connected'
              ? `${t('connectors.connected', 'Connected')} · ${regionLabel}`
              : t(`connectors.status_${bot.status}`, bot.status)}
          </Badge>
        )}
      </div>

      <div className="space-y-4 rounded-xl border border-border bg-card p-4">
        <FeishuDefaultBotRow
          bot={bot}
          hasActiveQr={Boolean(activeSession && activeSession.status !== 'completed')}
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

        {activeSession && activeSession.status !== 'completed' && (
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
        )}

        {bot && (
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
        )}

        <div className="flex items-center justify-between gap-4 border-t border-border pt-3.5">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-medium text-foreground">
                {t('connectors.mentionFreeTitle', 'Mention-free group replies')}
              </span>
              <Badge variant="neutral" className="text-[10px]">
                {t('connectors.optional', 'Optional')}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                'connectors.mentionFreeDesc',
                'Allows replying in synced groups without @Bot. May require workspace admin approval.'
              )}
            </p>
          </div>
          <Switch
            checked={overview.settings.mentionFreeGroupReplies}
            onCheckedChange={(checked) => {
              const daemon = useWorkspaceStore.getState().daemon
              if (daemon)
                void updateConnectorSettings(daemon, 'feishu', { mentionFreeGroupReplies: checked })
            }}
          />
        </div>

        <div className="border-t border-border pt-3">
          <button
            type="button"
            onClick={() => setManualOpen((prev) => !prev)}
            className="flex w-full items-center justify-between text-xs text-muted-foreground hover:text-foreground"
          >
            <span className="inline-flex items-center gap-1.5">
              {manualOpen ? (
                <ChevronDown className="size-3.5" />
              ) : (
                <ChevronRight className="size-3.5" />
              )}
              {t('connectors.advancedManualTitle', 'Advanced: Enter App ID & Secret manually')}
            </span>
            <span>{t('connectors.forItProvisioned', 'For IT-provisioned apps')}</span>
          </button>
          {manualOpen && (
            <div className="mt-3">
              <ConnectorManualForm busy={busy} error={error} onSubmit={submitManual} />
            </div>
          )}
        </div>
      </div>

      <ConnectorAllowlistCard
        provider="feishu"
        allowlist={overview.allowlist}
        pairing={pairing}
        hasDefaultBot={Boolean(bot)}
      />
    </div>
  )
}
