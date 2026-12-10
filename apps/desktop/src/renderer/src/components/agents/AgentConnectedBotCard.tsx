import type { ConnectorBotSummary } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { ConnectorMissingScopesBanner } from '@/components/settings/connectors/ConnectorMissingScopesBanner'
import { ConnectorBrandIcon } from '@/components/settings/connectors/ConnectorBrandIcon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

export function AgentConnectedBotCard({
  bot,
  busy,
  onDisconnect,
  onRecheck
}: {
  readonly bot: ConnectorBotSummary
  readonly busy: boolean
  onDisconnect(): void
  onRecheck(): void
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <ConnectorBrandIcon brand="feishu" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-xs font-semibold text-foreground">
                {bot.botName || bot.externalAppId}
              </span>
              <Badge
                variant={bot.status === 'connected' ? 'ready' : 'neutral'}
                className="text-[10px]"
              >
                {t('connectors.connected', 'Connected')}
              </Badge>
            </div>
            <div className="text-[11px] text-muted-foreground">
              {t('connectors.feishuShort', 'Feishu')}
            </div>
          </div>
        </div>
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
      </div>
      <ConnectorMissingScopesBanner bot={bot} busy={busy} onRecheck={onRecheck} />
    </div>
  )
}
