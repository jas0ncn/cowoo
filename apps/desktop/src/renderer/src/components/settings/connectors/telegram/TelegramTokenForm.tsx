import { useId, useRef, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { openConnectorExternalUrl } from '@/lib/connector-links'

export function TelegramTokenForm({
  busy,
  disabled,
  onSubmit,
  onCancel
}: {
  readonly busy: boolean
  readonly disabled: boolean
  onSubmit(token: string): void
  onCancel?: () => void
}) {
  const { t } = useTranslation()
  const tokenId = useId()
  const input = useRef<HTMLInputElement>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || disabled || !input.current) return
    const token = input.current.value.trim()
    input.current.value = ''
    if (token) onSubmit(token)
  }

  return (
    <form onSubmit={submit} className="space-y-3 py-3">
      <FormField
        label={t('telegram.token', 'Bot token')}
        htmlFor={tokenId}
        action={
          <Button
            type="button"
            size="xs"
            variant="link"
            onClick={() => openConnectorExternalUrl('https://t.me/BotFather')}
          >
            {t('telegram.openBotFather', 'Open BotFather')}
          </Button>
        }
      >
        <Input
          ref={input}
          id={tokenId}
          type="password"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          disabled={busy || disabled}
          required
        />
      </FormField>
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
            {t('common.cancel', 'Cancel')}
          </Button>
        )}
        <Button type="submit" size="sm" disabled={busy || disabled}>
          {busy
            ? t('telegram.verifying', 'Verifying…')
            : t('connectors.verifyAndSave', 'Verify & Save')}
        </Button>
      </div>
    </form>
  )
}
