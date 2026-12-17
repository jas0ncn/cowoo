import type { EngineKind, EngineModelCatalog } from '@cowoo/shared'
import { ChevronDown } from 'lucide-react'
import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { selectTriggerClassName } from '@/components/ui/select'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { ModelPickerContent } from './ModelPickerContent'
import type { ModelReasoning } from './ModelReasoningOptions'
import { defaultModelOptionId } from './model-options'

interface ModelSelectProps {
  readonly value: string | null
  readonly catalog?: EngineModelCatalog
  readonly engine?: EngineKind
  readonly reasoning?: ModelReasoning
  readonly triggerClassName?: string
  readonly contentClassName?: string
  readonly align?: 'start' | 'center' | 'end'
  readonly side?: 'top' | 'bottom' | 'left' | 'right'
  readonly disabled?: boolean
  onChange(model: string | null): void
}

export const ModelSelect = memo(function ModelSelect({
  value,
  catalog,
  engine,
  reasoning,
  triggerClassName,
  contentClassName,
  align = 'start',
  side = 'bottom',
  disabled = false,
  onChange
}: ModelSelectProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const defaultId = defaultModelOptionId(catalog)
  const defaultName = catalog?.models.find((model) => model.id === defaultId)?.label ?? defaultId
  const defaultLabel = defaultName ?? t('agent.defaultModel', 'Engine Default')
  const selectedLabel = value
    ? (catalog?.models.find((model) => model.id === value)?.label ?? value)
    : (defaultName ?? defaultLabel)
  const effective =
    reasoning?.value && reasoning.levels.includes(reasoning.value)
      ? reasoning.value
      : reasoning?.defaultValue && reasoning.levels.includes(reasoning.defaultValue)
        ? reasoning.defaultValue
        : undefined
  const levelLabel = effective
    ? t(`reasoning.${effective}`, { defaultValue: effective })
    : undefined

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={`${t('agent.modelLabel', 'Model')} · ${selectedLabel}${levelLabel ? ` · ${levelLabel}` : ''}`}
          className={cn(
            selectTriggerClassName,
            'w-full min-w-0 text-left font-normal',
            triggerClassName
          )}
        >
          <span className="flex min-w-0 items-baseline gap-1">
            <span className="truncate">{selectedLabel}</span>
            {levelLabel && (
              <span className="shrink-0 text-xs text-muted-foreground">({levelLabel})</span>
            )}
          </span>
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align={align}
        side={side}
        className={cn(
          'flex max-h-[min(17.5rem,var(--radix-popper-available-height,calc(100dvh-1rem)))] w-[min(21rem,calc(100vw-1rem))] flex-col overflow-hidden p-0',
          contentClassName
        )}
      >
        <ModelPickerContent
          value={value}
          catalog={catalog}
          engine={engine}
          reasoning={reasoning}
          disabled={disabled}
          onSelect={(next) => {
            onChange(next)
            if (!reasoning?.levels.length) setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
})
