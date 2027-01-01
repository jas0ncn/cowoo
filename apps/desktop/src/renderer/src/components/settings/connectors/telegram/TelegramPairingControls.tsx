import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { TelegramExternalButton } from './TelegramExternalButton'
import { useTelegramRequestExpired } from './use-telegram-request-expired'

export function TelegramPairingControls({
  account,
  pending,
  busy,
  disabled,
  onStart,
  onConfirm,
  onCancel
}: {
  readonly account: string | null
  readonly pending: {
    readonly url: string | null
    readonly expiresAt: number
    readonly candidate: string | null
  } | null
  readonly busy: boolean
  readonly disabled: boolean
  onStart(): void
  onConfirm(): void
  onCancel(): void
}) {
  const { t } = useTranslation()
  const expired = useTelegramRequestExpired(pending?.expiresAt)

  if (pending && !expired) {
    return (
      <div className="space-y-2 py-3">
        <p role="status" className="text-xs leading-relaxed text-muted-foreground">
          {pending.candidate
            ? t(
                'telegram.confirmAccount',
                'Confirm {{account}} as your Telegram account. Tasks from this account run with Full access.',
                { account: pending.candidate }
              )
            : pending.url
              ? t(
                  'telegram.waitingForStart',
                  'Open the bot’s private chat and tap Start with your own Telegram account.'
                )
              : t(
                  'telegram.linkUnavailable',
                  'This link is no longer available. Cancel and create a new one.'
                )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {pending.candidate ? (
            <Button type="button" size="xs" disabled={busy || disabled} onClick={onConfirm}>
              {t('telegram.confirmPairing', 'Confirm account')}
            </Button>
          ) : (
            <TelegramExternalButton url={pending.url} primary />
          )}
          <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={onCancel}>
            {t('common.cancel', 'Cancel')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-3">
      <p className="text-xs text-muted-foreground">
        {expired
          ? t('telegram.requestExpired', 'This link expired. Create a new link.')
          : account
            ? t('telegram.pairedAccount', 'Paired account: {{account}}', { account })
            : t(
                'telegram.pairingRequired',
                'Pair your Telegram account to use private chat or bind a group.'
              )}
      </p>
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={busy || disabled}
        onClick={onStart}
      >
        {account && !expired
          ? t('telegram.pairAgain', 'Pair a different account')
          : t('telegram.pairAccount', 'Pair my account')}
      </Button>
    </div>
  )
}
