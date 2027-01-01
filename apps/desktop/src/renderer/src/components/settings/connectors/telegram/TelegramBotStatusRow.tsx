import type { TelegramBotSummary } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { telegramBotUrl } from '@/lib/telegram-links'
import { TelegramExternalButton } from './TelegramExternalButton'
import { telegramBotStatus } from './telegram-copy'

export function TelegramBotStatusRow({
  bot,
  disabled,
  onToggle
}: {
  readonly bot: TelegramBotSummary
  readonly disabled: boolean
  onToggle(enabled: boolean): void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium break-words">{bot.displayName}</span>
          <Badge
            variant={bot.status === 'connected' ? 'ready' : bot.issue ? 'attention' : 'neutral'}
          >
            {telegramBotStatus(t, bot)}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">@{bot.username}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <TelegramExternalButton url={telegramBotUrl(bot.username)} />
        <Switch
          checked={bot.enabled}
          disabled={disabled}
          aria-label={t('connectors.botEnabled', 'Enable bot')}
          onCheckedChange={onToggle}
        />
      </div>
    </div>
  )
}
