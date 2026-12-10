import type { MessageOrigin } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { ConnectorBrandIcon } from '@/components/settings/connectors/ConnectorBrandIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export function MessageOriginBadge({ origin }: { readonly origin?: MessageOrigin }) {
  const { t } = useTranslation()
  if (origin?.provider !== 'feishu') return null

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/60 px-1.5 py-0.5 text-[10.5px] leading-none font-medium text-muted-foreground">
          <ConnectorBrandIcon brand="feishu" className="size-2.5" />
          <span>{t('connectors.feishuShort', 'Feishu')}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {t('connectors.sentFromFeishu', 'Sent from Feishu')}
      </TooltipContent>
    </Tooltip>
  )
}
