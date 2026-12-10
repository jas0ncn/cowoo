import type { ConnectorBotSummary } from '@cowoo/shared'
import { QrCode } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { ConnectorBrandIcon } from './ConnectorBrandIcon'

interface FeishuDefaultBotRowProps {
  readonly bot: ConnectorBotSummary | null
  readonly hasActiveQr: boolean
  readonly busy: boolean
  onStartQr(existingAppId?: string | null): void
  onDisconnect(botId: string): void
  onToggleEnabled(botId: string, enabled: boolean): void
}

export function FeishuDefaultBotRow({
  bot,
  hasActiveQr,
  busy,
  onStartQr,
  onDisconnect,
  onToggleEnabled
}: FeishuDefaultBotRowProps) {
  const { t } = useTranslation()

  if (!bot) {
    if (hasActiveQr) return null
    return (
      <div className="flex flex-wrap items-center justify-between gap-5 py-2.5">
        <div className="min-w-0 space-y-1">
          <p className="text-[13.5px] font-medium text-foreground">
            {t('connectors.connectFeishuTitle', 'Connect with Feishu QR')}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'connectors.connectFeishuDesc',
              'Scan with Feishu / Lark mobile to create your Bot, enable WebSocket, and pair your account in one step.'
            )}
          </p>
        </div>
        <Button type="button" size="sm" disabled={busy} onClick={() => onStartQr(null)}>
          <QrCode className="size-3.5" />
          {t('connectors.connectWithQr', 'Connect with Feishu QR')}
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-5 py-2.5">
      <div className="flex min-w-0 items-center gap-3">
        <div className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-background">
          <ConnectorBrandIcon brand="feishu" className="size-5" />
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className="truncate text-[13.5px] font-medium text-foreground">
            {bot.botName || bot.externalAppId}
          </div>
          <div className="select-text truncate font-mono text-xs text-muted-foreground">
            {bot.externalAppId}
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
  )
}
