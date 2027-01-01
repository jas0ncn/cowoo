import type { TelegramConnectorOverview } from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { telegramApi } from '@/lib/telegram-connector-api'
import { useTelegramConnectorsStore } from '@/state/telegram-connectors-store'
import { SettingsGroup } from '../../SettingsGroup'
import { TelegramConfirmDialog } from './TelegramConfirmDialog'
import { TelegramPairingControls } from './TelegramPairingControls'
import { telegramPersonLabel } from './telegram-copy'
import { useTelegramAction } from './use-telegram-action'

export function TelegramOwnerSettings({
  overview,
  disabled
}: {
  readonly overview: TelegramConnectorOverview
  readonly disabled: boolean
}) {
  const { t } = useTranslation()
  const { owner, pairing } = overview
  const link = useTelegramConnectorsStore((state) => state.pairingLink)
  const [confirmRevoke, setConfirmRevoke] = useState(false)
  const { busy, error, run } = useTelegramAction()
  const readyBots = overview.bots.filter((bot) => bot.enabled && bot.status === 'connected')
  const preferredBot = readyBots.find((bot) => bot.role === 'woo') ?? readyBots[0]
  const active =
    pairing?.status === 'waiting_for_start' || pairing?.status === 'awaiting_confirmation'
  const pending = active
    ? {
        url: link?.pairingId === pairing.id ? link.startUrl : null,
        expiresAt: pairing.expiresAt,
        candidate: pairing.candidate ? telegramPersonLabel(pairing.candidate) : null
      }
    : null
  const revoke = t('telegram.revokePairing', 'Revoke pairing')

  return (
    <SettingsGroup title={t('telegram.owner', 'My Telegram account')}>
      <TelegramPairingControls
        account={owner ? telegramPersonLabel(owner) : null}
        pending={pending}
        busy={busy || disabled}
        disabled={!preferredBot}
        onStart={() => {
          if (preferredBot) void run((daemon) => telegramApi.startPairing(daemon, preferredBot.id))
        }}
        onConfirm={() => {
          if (pairing) void run((daemon) => telegramApi.confirmPairing(daemon, pairing.id))
        }}
        onCancel={() => {
          if (pairing) void run((daemon) => telegramApi.cancelPairing(daemon, pairing.id))
        }}
      />
      {!preferredBot && !pending && (
        <p className="py-2 text-xs text-muted-foreground">
          {t('telegram.botUnavailable', 'Enable a connected Telegram bot and try again.')}
        </p>
      )}
      {owner && !pending && (
        <div className="py-2">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy || disabled}
            onClick={() => setConfirmRevoke(true)}
          >
            {revoke}
          </Button>
        </div>
      )}
      {confirmRevoke && (
        <TelegramConfirmDialog
          title={revoke}
          description={t(
            'telegram.revokePairingDescription',
            'Revoke the current account’s access to Telegram private chats and owner actions?'
          )}
          busy={busy}
          disabled={disabled}
          onClose={() => setConfirmRevoke(false)}
          onConfirm={() => {
            setConfirmRevoke(false)
            void run(telegramApi.revokeOwner)
          }}
        />
      )}
      {error && (
        <p role="alert" className="py-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </SettingsGroup>
  )
}
