import type { WeixinConnectorOverview } from '@cowoo/shared'
import { AlertCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { SettingsGroup } from '../SettingsGroup'
import { ConnectorBrandIcon } from './ConnectorBrandIcon'
import { WeChatRoutingCard } from './WeChatRoutingCard'

interface WeChatConnectedCardProps {
  readonly overview: WeixinConnectorOverview
  readonly busy: boolean
  onToggleEnabled(enabled: boolean): void
  onSelectDefaultProject(projectId: string | null): void
  onSelectDefaultAgent(agentId: string | null): void
  onDisconnect(): void
}

export function WeChatConnectedCard({
  overview,
  busy,
  onToggleEnabled,
  onSelectDefaultProject,
  onSelectDefaultAgent,
  onDisconnect
}: WeChatConnectedCardProps) {
  const { t } = useTranslation()

  const statusBadgeVariant =
    overview.status === 'connected'
      ? 'ready'
      : overview.status === 'reconnecting'
        ? 'attention'
        : 'neutral'

  const statusLabel =
    overview.status === 'connected'
      ? t('connectors.weixinStatusConnected', 'Connected')
      : overview.status === 'reconnecting'
        ? t('connectors.weixinStatusReconnecting', 'Reconnecting')
        : t('connectors.weixinStatusDisconnected', 'Disconnected')

  const quotaReached = overview.consecutiveOutboundCount >= overview.outboundQuotaLimit
  const showWindowNotice = overview.contextWindowExpired || quotaReached

  return (
    <div className="space-y-4">
      <SettingsGroup title={t('connectors.weixinName', 'WeChat')}>
        <div className="flex flex-wrap items-center justify-between gap-4 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-background">
              <ConnectorBrandIcon brand="weixin" className="size-5" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5 text-[13.5px] font-medium text-foreground">
                <span>{t('connectors.weixinBotTitle', 'WeChat ClawBot')}</span>
                <Badge variant={statusBadgeVariant}>{statusLabel}</Badge>
                <Badge variant="neutral">{t('connectors.weixinOwnerLocked', 'Owner locked')}</Badge>
              </div>
              <div className="select-text truncate font-mono text-xs text-muted-foreground">
                {overview.ilinkBotId}
                {overview.ownerUserId ? ` · ${overview.ownerUserId}` : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={busy}
              onClick={onDisconnect}
            >
              {t('connectors.disconnect', 'Disconnect')}
            </Button>
            <Switch
              checked={overview.enabled}
              disabled={busy}
              aria-label={t('connectors.weixinEnableToggle', 'Enable WeChat connector')}
              onCheckedChange={onToggleEnabled}
            />
          </div>
        </div>

        {showWindowNotice && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-status-attention/35 bg-status-attention/10 px-3 py-2 text-xs text-foreground"
          >
            <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-status-attention" />
            <span>
              {overview.contextWindowExpired
                ? t(
                    'connectors.weixinWindowExpired',
                    'WeChat reply window expired — send any message in WeChat to resume syncing.'
                  )
                : t('connectors.weixinQuotaReached', {
                    count: overview.consecutiveOutboundCount,
                    limit: overview.outboundQuotaLimit,
                    defaultValue:
                      'WeChat reply quota reached ({{count}}/{{limit}}) — send a message in WeChat to continue syncing.'
                  })}
            </span>
          </div>
        )}
      </SettingsGroup>

      <WeChatRoutingCard
        overview={overview}
        busy={busy}
        onSelectDefaultProject={onSelectDefaultProject}
        onSelectDefaultAgent={onSelectDefaultAgent}
      />
    </div>
  )
}
