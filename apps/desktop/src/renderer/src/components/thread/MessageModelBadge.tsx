import type { Agent } from '@cowoo/shared'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useEngineSettingsStore } from '@/state/engine-settings-store'

interface MessageModelBadgeProps {
  readonly agent: Agent
}

export const MessageModelBadge = memo(function MessageModelBadge({
  agent
}: MessageModelBadgeProps) {
  const { t } = useTranslation()

  // Resolve the model the turn ran with, mirroring the composer's selection order.
  const label = useEngineSettingsStore((state) => {
    const catalog = state.modelCatalogs[agent.engine]
    const id =
      agent.model ?? state.engineSettings[agent.engine]?.defaultModel ?? catalog?.defaultModel
    if (!id) return null
    return catalog?.models.find((entry) => entry.id === id)?.label ?? id
  })

  if (!label) return null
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
