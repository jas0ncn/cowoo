import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useTelegramConnectorsStore } from '@/state/telegram-connectors-store'
import { useUiShellStore, type TelegramSettingsTarget } from '@/state/ui-shell-store'
import { SettingsGroup, SettingsRow } from '../../SettingsGroup'
import { telegramBotStatus } from './telegram-copy'

export function TelegramConnectorEntry({
  target
}: {
  readonly target: Exclude<TelegramSettingsTarget, { kind: 'project' }>
}) {
  const { t } = useTranslation()
  const live = useTelegramConnectorsStore((state) => state.live)
  const bot = useTelegramConnectorsStore((state) =>
    state.overview?.bots.find((entry) =>
      target.kind === 'woo' ? entry.role === 'woo' : entry.agentId === target.agentId
    )
  )
  const privateChatReady =
    live && target.kind === 'woo' && bot?.status === 'connected' && bot.privateChatEnabled
  const status = live ? telegramBotStatus(t, bot) : t('connectors.notConnected', 'Not connected')

  return (
    <SettingsGroup title={t('telegram.name', 'Telegram')}>
      <SettingsRow
        label={
          bot
            ? `@${bot.username}`
            : target.kind === 'woo'
              ? t('connectors.wooBot', 'Woo Bot')
              : t('connectors.agentBot', 'Agent Bot')
        }
        description={
          privateChatReady ? t('telegram.privateChatReady', 'Private chat ready') : status
        }
        control={
          <Button
            variant="outline"
            size="xs"
            type="button"
            onClick={() => useUiShellStore.getState().openTelegramSettings(target)}
          >
            {t('telegram.manage', 'Manage Telegram')}
          </Button>
        }
      />
    </SettingsGroup>
  )
}
