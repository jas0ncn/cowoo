import type { MessageOrigin } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { ConnectorBrandIcon } from '@/components/settings/connectors/ConnectorBrandIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { TelegramMessageOriginBadge } from './TelegramMessageOriginBadge'

export function MessageOriginBadge({ origin }: { readonly origin?: MessageOrigin }) {
  const { t } = useTranslation()
  if (origin?.provider === 'telegram')
    return <TelegramMessageOriginBadge source={origin.telegram} />
  if (origin?.provider !== 'feishu' && origin?.provider !== 'weixin') return null

  const isWeixin = origin.provider === 'weixin'
  const label = isWeixin
    ? t('connectors.weixinShort', 'WeChat')
    : t('connectors.feishuShort', 'Feishu')
  const tooltip = isWeixin
    ? t('connectors.sentFromWeixin', 'Sent from WeChat')
    : t('connectors.sentFromFeishu', 'Sent from Feishu')

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/60 px-1.5 py-0.5 text-[10.5px] leading-none font-medium">
          <ConnectorBrandIcon brand={origin.provider} className="size-2.5" />
          <span>{label}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{tooltip}</TooltipContent>
    </Tooltip>
  )
}
