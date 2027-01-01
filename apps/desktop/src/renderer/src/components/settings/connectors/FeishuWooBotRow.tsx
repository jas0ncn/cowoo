import { WooAvatar } from '@/components/woo/WooAvatar'
import { buildConnectorBotChatUrl } from '@/lib/connector-links'
import { useUiShellStore } from '@/state/ui-shell-store'
import { ConnectorChatLink } from './ConnectorChatLink'
import type { WooFeishuStatus } from './woo-feishu-status'
import { FeishuWooDmStatusBanner } from './FeishuWooDmStatusBanner'
import { Badge } from '@/components/ui/badge'
import { ConnectorMissingScopesBanner } from './ConnectorMissingScopesBanner'
import type { ConnectorPairingSession } from '@cowoo/shared'
import { QrCode } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'

interface FeishuWooBotRowProps {
  readonly status: WooFeishuStatus
  readonly loaded: boolean
  readonly pairing: ConnectorPairingSession | null
  onPair(): void
  readonly hasActiveQr: boolean
  readonly busy: boolean
  onStartQr(existingAppId?: string | null): void
  onRecheck(botId: string): void
  onDisconnect(botId: string): void
  onToggleEnabled(botId: string, enabled: boolean): void
}

export function FeishuWooBotRow({
  status,
  loaded,
  onPair,
  pairing,
  hasActiveQr,
  busy,
  onStartQr,
  onDisconnect,
  onRecheck,
  onToggleEnabled
}: FeishuWooBotRowProps) {
  const { t } = useTranslation()

  const { bot, boundEntry, warningKind } = status
  if (!bot) {
    if (hasActiveQr) return null
    return (
      <div className="flex flex-wrap items-center justify-between gap-5 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <WooAvatar className="size-8 shrink-0" />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
              {t('connectors.wooBot', 'Woo Bot')}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t('connectors.wooSummary')}
            </p>
          </div>
        </div>
        <Button type="button" size="sm" disabled={busy} onClick={() => onStartQr(null)}>
          <QrCode className="size-3.5" />
          {t('connectors.createWooQr', 'Create Woo Bot via QR')}
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-2 py-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <WooAvatar className="size-8 shrink-0" />
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5 text-[13.5px] font-medium text-foreground">
              <ConnectorChatLink
                label={bot.botName || bot.externalAppId}
                url={buildConnectorBotChatUrl('feishu', bot)}
                tooltip={t('connectors.openInFeishu')}
              />
              <Badge variant="neutral">{t('connectors.wooBot', 'Woo Bot')}</Badge>
              <Badge variant={bot.enabled && bot.status === 'connected' ? 'ready' : 'neutral'}>
                {!bot.enabled
                  ? t('connectors.status_disabled')
                  : t(`connectors.status_${bot.status}`, bot.status)}{' '}
                ·{' '}
                {bot.domain === 'lark'
                  ? t('connectors.regionLark', 'Lark Global')
                  : t('connectors.regionFeishu', 'Feishu CN')}
              </Badge>
            </div>
            <div className="select-text truncate font-mono text-xs text-muted-foreground">
              {['@Woo', boundEntry?.displayName || boundEntry?.id, bot.externalAppId]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => useUiShellStore.getState().selectSettingsSection('woo', 'wooFeishu')}
          >
            {t('connectors.configureAgentBot', 'Configure')}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            disabled={busy}
            onClick={() => onDisconnect(bot.id)}
          >
            {t('connectors.disconnect', 'Disconnect')}
          </Button>
          <Switch
            checked={bot.enabled}
            disabled={busy}
            aria-label={t('connectors.botEnabled', 'Enable bot')}
            onCheckedChange={(enabled) => onToggleEnabled(bot.id, enabled)}
          />
        </div>
      </div>
      {loaded && warningKind && (
        <FeishuWooDmStatusBanner
          warning={warningKind}
          busy={busy}
          pairing={pairing}
          onPair={onPair}
        />
      )}
      {bot.missingRequiredScopes.length > 0 && (
        <ConnectorMissingScopesBanner bot={bot} busy={busy} onRecheck={() => onRecheck(bot.id)} />
      )}
    </div>
  )
}
