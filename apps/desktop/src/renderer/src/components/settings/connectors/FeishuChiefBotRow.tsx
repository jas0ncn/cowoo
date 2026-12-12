import { Badge } from '@/components/ui/badge'
import { ConnectorMissingScopesBanner } from './ConnectorMissingScopesBanner'
import type { ConnectorBotSummary } from '@cowoo/shared'
import { QrCode } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { ConnectorBrandIcon } from './ConnectorBrandIcon'

interface FeishuChiefBotRowProps {
  readonly bot: ConnectorBotSummary | null
  readonly hasActiveQr: boolean
  readonly busy: boolean
  onStartQr(existingAppId?: string | null): void
  onRecheck(botId: string): void
  onDisconnect(botId: string): void
  onToggleEnabled(botId: string, enabled: boolean): void
}

export function FeishuChiefBotRow({
  bot,
  hasActiveQr,
  busy,
  onStartQr,
  onDisconnect,
  onRecheck,
  onToggleEnabled
}: FeishuChiefBotRowProps) {
  const { t } = useTranslation()

  if (!bot) {
    if (hasActiveQr) return null
    return (
      <div className="flex flex-wrap items-center justify-between gap-5 py-2.5">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
            {t('connectors.chiefBot', 'Chief Bot')}
            <Badge variant="neutral">{t('connectors.futureChief', 'Future: Chief Agent')}</Badge>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'connectors.chiefSummary',
              'Routes project topics to the Lead and syncs standalone groups.'
            )}{' '}
            · {t('connectors.noDmYet', 'No DM yet')}
          </p>
        </div>
        <Button type="button" size="sm" disabled={busy} onClick={() => onStartQr(null)}>
          <QrCode className="size-3.5" />
          {t('connectors.createChiefQr', 'Create Chief Bot via QR')}
        </Button>
      </div>
    )
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-5 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-background">
            <ConnectorBrandIcon brand="feishu" className="size-5" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5 text-[13.5px] font-medium text-foreground">
              <span className="truncate">{bot.botName || bot.externalAppId}</span>
              <Badge variant="neutral">{t('connectors.chiefBot', 'Chief Bot')}</Badge>
              <Badge variant={bot.status === 'connected' ? 'ready' : 'neutral'}>
                {t(`connectors.status_${bot.status}`, bot.status)} ·{' '}
                {bot.domain === 'lark'
                  ? t('connectors.regionLark', 'Lark Global')
                  : t('connectors.regionFeishu', 'Feishu CN')}
              </Badge>
            </div>
            <div className="select-text truncate font-mono text-xs text-muted-foreground">
              {bot.externalAppId} · {t('connectors.noDmYet', 'No DM yet')} ·{' '}
              {t('connectors.futureChief', 'Future: Chief Agent')}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => onStartQr(bot.externalAppId)}
          >
            <QrCode className="size-3.5" />
            {t('connectors.reauthorizeQr', 'Re-authorize QR')}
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
      {bot.missingRequiredScopes.length > 0 && (
        <ConnectorMissingScopesBanner bot={bot} busy={busy} onRecheck={() => onRecheck(bot.id)} />
      )}
    </div>
  )
}
