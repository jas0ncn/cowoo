import type { ConnectorBotSummary } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { ConnectorChatLink } from '@/components/settings/connectors/ConnectorChatLink'
import { ConnectorMissingScopesBanner } from '@/components/settings/connectors/ConnectorMissingScopesBanner'
import { FeishuGroupHistoryUpgrade } from '@/components/settings/connectors/FeishuGroupHistoryCard'
import { ConnectorBrandIcon } from '@/components/settings/connectors/ConnectorBrandIcon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { buildConnectorBotChatUrl } from '@/lib/connector-links'

export function AgentConnectedBotCard({
  bot,
  agentName,
  archived,
  busy,
  onReauthorize,
  onToggleEnabled,
  onDisconnect,
  onRecheck
}: {
  readonly bot: ConnectorBotSummary
  readonly agentName: string
  readonly archived: boolean
  readonly busy: boolean
  onReauthorize(): void
  onToggleEnabled(enabled: boolean): void
  onDisconnect(): void
  onRecheck(): void
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ConnectorChatLink
              label={bot.botName || bot.externalAppId}
              url={buildConnectorBotChatUrl('feishu', bot)}
              tooltip={t('connectors.openInFeishu', 'Open in Feishu')}
              leading={<ConnectorBrandIcon brand="feishu" />}
            />
            <Badge variant="neutral">{t('connectors.agentBot', 'Agent Bot')}</Badge>
            <Badge variant={bot.status === 'connected' ? 'ready' : 'neutral'}>
              {t(`connectors.status_${bot.status}`, bot.status)}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {bot.externalAppId} ·{' '}
            {t('connectors.directAgent', { name: agentName, defaultValue: 'Direct @{{name}}' })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="xs" variant="outline" disabled={busy || archived} onClick={onReauthorize}>
            {t('connectors.reauthorizeQr', 'Re-authorize QR')}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            className="text-destructive"
            disabled={busy}
            onClick={onDisconnect}
          >
            {t('connectors.disconnect', 'Disconnect')}
          </Button>
          <Switch
            checked={bot.enabled}
            disabled={busy || archived}
            onCheckedChange={onToggleEnabled}
            aria-label={t('connectors.botEnabled', 'Enable bot')}
          />
        </div>
      </div>
      <FeishuGroupHistoryUpgrade bot={bot} busy={busy} onRecheck={onRecheck} compact />
      <ConnectorMissingScopesBanner bot={bot} busy={busy} onRecheck={onRecheck} />
    </div>
  )
}
