import type { TelegramDelivery } from '@cowoo/shared'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { ConnectorBrandIcon } from '@/components/settings/connectors/ConnectorBrandIcon'
import { telegramIssueText } from '@/components/settings/connectors/telegram/telegram-copy'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTelegramConnectorsStore } from '@/state/telegram-connectors-store'

function deliveryStatus(t: TFunction, status: TelegramDelivery['status']): string {
  switch (status) {
    case 'sent':
      return t('telegram.replySent', 'Sent to Telegram')
    case 'rate_limited':
      return t('telegram.rateLimited', 'Rate limited')
    case 'failed':
      return t('telegram.replyFailed', 'Telegram delivery failed')
    case 'uncertain':
      return t('telegram.replyUncertain', 'Telegram delivery unconfirmed')
    case 'cancelled':
      return t('telegram.replyCancelled', 'Telegram delivery cancelled')
    default:
      return t('telegram.replySending', 'Sending to Telegram')
  }
}

export function TelegramDeliveryBadge({ messageId }: { readonly messageId: string }) {
  const { t } = useTranslation()
  const delivery = useTelegramConnectorsStore((state) => state.deliveriesByResponse[messageId])
  if (!delivery) return null
  const label = deliveryStatus(t, delivery.status)
  const attention =
    delivery.status === 'uncertain' ||
    delivery.status === 'failed' ||
    delivery.status === 'rate_limited'
  const issue =
    delivery.issue ??
    (delivery.status === 'uncertain' ? { code: 'delivery_uncertain' as const } : null)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge tabIndex={0} variant={attention ? 'attention' : 'neutral'} role="status">
          <ConnectorBrandIcon brand="telegram" className="size-2.5" />
          {label}
        </Badge>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {issue && <p>{telegramIssueText(t, issue)}</p>}
        <p>
          {t('telegram.deliveryProgress', '{{sent}} of {{total}} parts sent', {
            sent: delivery.sentParts,
            total: delivery.totalParts
          })}
        </p>
      </TooltipContent>
    </Tooltip>
  )
}
