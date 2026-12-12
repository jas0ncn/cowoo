import type { ConnectorBotSummary } from '@cowoo/shared'
import { Copy, ExternalLink, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  recheckConnectorBot,
  refreshConnectorAuthSession,
  startConnectorAuthSession
} from '@/lib/daemon-client'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SettingsGroup } from '../SettingsGroup'
import { ConnectorQrPanel } from './ConnectorQrPanel'

export function FeishuGroupHistoryUpgrade({
  bot,
  compact = false,
  busy: parentBusy,
  onRecheck
}: {
  readonly bot: ConnectorBotSummary
  readonly compact?: boolean
  readonly busy?: boolean
  readonly onRecheck?: () => void
}) {
  const { t } = useTranslation()
  const [sessionId, setSessionId] = useState<string>()
  const session = useConnectorsStore((state) =>
    sessionId ? state.authSessions[sessionId] : undefined
  )
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState(false)
  if (bot.groupHistoryGranted || !bot.groupHistoryBatchImportJson) return null
  const run = async (operation: () => Promise<unknown>) => {
    setBusy(true)
    setError(false)
    try {
      await operation()
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  const startQr = async () => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    const { session: next } =
      sessionId && session?.status !== 'completed'
        ? await refreshConnectorAuthSession(daemon, bot.provider, sessionId)
        : await startConnectorAuthSession(daemon, bot.provider, {
            scope: bot.scope,
            agentId: bot.agentId,
            defaultProjectId: bot.defaultProjectId,
            existingAppId: bot.externalAppId
          })
    useConnectorsStore.getState().applyAuthSession(next)
    setSessionId(next.sessionId)
  }
  return (
    <div className={compact ? 'space-y-2 rounded-lg border border-border p-3' : 'space-y-2.5 py-3'}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold">{t('connectors.groupHistoryEnable')}</span>
        {!compact && <Badge variant="neutral">{bot.botName || bot.externalAppId}</Badge>}
      </div>
      {!compact && (
        <p className="text-xs text-muted-foreground">{t('connectors.groupHistoryMissing')}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await navigator.clipboard.writeText(bot.groupHistoryBatchImportJson!)
              setCopied(true)
            })
          }
        >
          <Copy className="size-3" />
          {t(copied ? 'connectors.copiedBatchJson' : 'connectors.copyBatchJson')}
        </Button>
        {bot.openPlatformUrl && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              if (bot.openPlatformUrl)
                void window.cowooDesktop?.openExternalUrl(bot.openPlatformUrl)
            }}
          >
            <ExternalLink className="size-3" />
            {t('connectors.openPlatform')}
          </Button>
        )}
        <Button
          size="xs"
          variant="secondary"
          disabled={busy || parentBusy}
          onClick={() => {
            if (onRecheck) return onRecheck()
            const daemon = useWorkspaceStore.getState().daemon
            if (daemon) void run(() => recheckConnectorBot(daemon, bot.provider, bot.id))
          }}
        >
          <RefreshCw className="size-3" />
          {t('connectors.recheck')}
        </Button>
        {!compact && (
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(startQr)}>
            {t('connectors.groupHistoryAuthorize')}
          </Button>
        )}
      </div>
      {!compact && session && session.status !== 'completed' && (
        <ConnectorQrPanel
          status={session.status}
          qrUrl={session.qrUrl}
          expiresAt={session.expiresAt}
          errorMessage={session.errorMessage}
          title={t('connectors.groupHistoryAuthorize')}
          description={t('connectors.groupHistoryMissing')}
          busy={busy}
          onRefresh={() => void run(startQr)}
        />
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {t('connectors.nativeGroupActionFailed')}
        </p>
      )}
    </div>
  )
}

export function FeishuGroupHistoryCard({
  bots
}: {
  readonly bots: readonly ConnectorBotSummary[]
}) {
  const { t } = useTranslation()
  if (bots.length === 0) return null
  const granted = bots.filter((bot) => bot.groupHistoryGranted).length
  return (
    <SettingsGroup
      title={t('connectors.groupHistoryTitle')}
      status={
        <Badge variant={granted === bots.length ? 'ready' : 'neutral'}>
          {t('connectors.groupHistoryGrantedCount', { granted, total: bots.length })}
        </Badge>
      }
    >
      <p className="py-3 text-xs leading-relaxed text-muted-foreground">
        {t('connectors.groupHistoryDescription')}
      </p>
      {bots
        .filter((bot) => !bot.groupHistoryGranted)
        .map((bot) => (
          <FeishuGroupHistoryUpgrade key={bot.id} bot={bot} />
        ))}
    </SettingsGroup>
  )
}
