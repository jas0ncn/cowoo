import type { TelegramPosition } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { ConnectorBrandIcon } from '@/components/settings/connectors/ConnectorBrandIcon'
import { telegramTopicLabel } from '@/components/settings/connectors/telegram/telegram-copy'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { openConnectorExternalUrl } from '@/lib/connector-links'
import { telegramBotUrl, telegramExternalUrl } from '@/lib/telegram-links'

export function TelegramMessageOriginBadge({ source }: { readonly source?: TelegramPosition }) {
  const { t } = useTranslation()
  const label = t('telegram.name', 'Telegram')
  const url =
    telegramExternalUrl(source?.url) ??
    (source?.chatType === 'private' ? telegramBotUrl(source.botUsername) : null)
  const details = source
    ? [
        source.chatType === 'private'
          ? `@${source.botUsername}`
          : (source.chatTitle ?? source.chatId),
        telegramTopicLabel(t, source),
        t('telegram.messageId', 'Message {{id}}', { id: source.messageId })
      ]
        .filter(Boolean)
        .join(' · ')
    : t('telegram.sentFrom', 'Sent from Telegram')
  const classes =
    'inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/60 px-1.5 py-0.5 text-[10.5px] leading-none font-medium'
  const content = (
    <>
      <ConnectorBrandIcon brand="telegram" className="size-2.5" />
      <span>{label}</span>
    </>
  )
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {url ? (
          <button
            type="button"
            className={classes}
            aria-label={`${t('telegram.open', 'Open Telegram')}: ${details}`}
            onClick={() => openConnectorExternalUrl(url)}
          >
            {content}
          </button>
        ) : (
          <span tabIndex={0} className={classes}>
            {content}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent side="bottom">{details}</TooltipContent>
    </Tooltip>
  )
}
