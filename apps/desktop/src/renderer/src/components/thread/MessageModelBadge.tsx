import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export const MessageModelBadge = memo(function MessageModelBadge({
  label
}: {
  readonly label: string
}) {
  const { t } = useTranslation()
  const description = `${t('agent.modelLabel', 'Model')}: ${label}`

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          aria-label={description}
          className="max-w-[12rem] cursor-default truncate px-1 text-[11px] text-muted-foreground"
        >
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{description}</TooltipContent>
    </Tooltip>
  )
})
