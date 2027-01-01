import { ArrowUpRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { openConnectorExternalUrl } from '@/lib/connector-links'
import { telegramExternalUrl } from '@/lib/telegram-links'

export function TelegramExternalButton({
  url,
  label,
  primary = false
}: {
  readonly url: string | null | undefined
  readonly label?: string
  readonly primary?: boolean
}) {
  const { t } = useTranslation()
  const href = telegramExternalUrl(url)
  if (!href) return null
  return (
    <Button
      type="button"
      variant={primary ? 'default' : 'outline'}
      size="xs"
      onClick={() => openConnectorExternalUrl(href)}
    >
      {label ?? t('telegram.open', 'Open Telegram')}
      <ArrowUpRight className="size-3" aria-hidden="true" />
    </Button>
  )
}
