import type { ChiefSettings, EngineProbeStatus, EngineKind } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { EngineLabel } from '@/components/agents/EngineLabel'
import { ModelSelect } from '@/components/agents/ModelSelect'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { cn } from '@/lib/class-names'
import { Button } from '@/components/ui/button'
import { tierModel, wooEngineDefaults } from './woo-models'

export function WooModelTiers({
  settings,
  compact = false,
  onChange
}: {
  compact?: boolean
  settings: ChiefSettings
  onChange: (patch: Partial<ChiefSettings>) => void
}) {
  const { t } = useTranslation()
  const catalog = useEngineSettingsStore((s) =>
    settings.engine ? s.modelCatalogs[settings.engine] : undefined
  )
  const quick = tierModel(catalog, 'quick')
  const deep = tierModel(catalog, 'deep')
  if (!quick && !deep) return null
  return (
    <div
      role="group"
      aria-label={t('agent.modelLabel')}
      className={
        compact
          ? 'flex flex-wrap gap-1.5'
          : 'mx-auto grid w-fit max-w-full auto-cols-fr grid-flow-col gap-1 rounded-xl bg-muted/75 p-1'
      }
    >
      {(
        [
          ['quick', quick],
          ['default', null],
          ['deep', deep]
        ] as const
      ).map(
        ([tier, id]) =>
          id !== undefined && (
            <Button
              key={tier}
              variant={compact ? 'outline' : 'ghost'}
              size="sm"
              aria-pressed={settings.model === id}
              className={cn(
                'aria-pressed:text-brand-text',
                compact
                  ? 'rounded-full aria-pressed:border-primary/40 aria-pressed:bg-brand-soft'
                  : 'h-auto min-h-7 min-w-0 rounded-lg px-3 whitespace-normal text-muted-foreground aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:shadow-sm'
              )}
              title={catalog?.models.find((m) => m.id === id)?.label ?? t('agent.defaultModel')}
              onClick={() => onChange({ model: id, reasoning: null })}
            >
              {t('wooSetup.' + tier)}
            </Button>
          )
      )}
    </div>
  )
}

export function WooEnginePicker({
  settings,
  engines,
  onChange,
  onManage
}: {
  settings: ChiefSettings
  engines: EngineProbeStatus[]
  onChange: (patch: Partial<ChiefSettings>) => void
  onManage: () => void
}) {
  const { t } = useTranslation()
  const catalogs = useEngineSettingsStore((s) => s.modelCatalogs)
  const catalog = settings.engine ? catalogs[settings.engine] : undefined
  const showHint = tierModel(catalog, 'quick') && tierModel(catalog, 'deep')
  const trigger =
    'ml-auto h-auto min-h-8 w-fit min-w-0 justify-end gap-2 bg-transparent py-1.5 px-1.5 text-right font-medium'
  return (
    <div className="space-y-3">
      {engines.length > 0 && (
        <div className="rounded-2xl border border-border bg-card px-4 pt-1.5 pb-4 shadow-xs">
          <div className="flex items-center gap-4 border-b border-border/70 py-1.5">
            <span className="shrink-0 text-[13px] text-muted-foreground">
              {t('agent.engineLabel')}
            </span>
            <Select
              value={settings.engine ?? ''}
              onValueChange={(value) => {
                const engine = value as EngineKind
                if (engine !== settings.engine)
                  onChange(wooEngineDefaults(engine, tierModel(catalogs[engine], 'quick')))
              }}
            >
              <SelectTrigger
                className={cn(
                  trigger,
                  '[&>span:first-child]:flex [&>span:first-child]:min-w-0 [&>span:first-child]:items-center'
                )}
                aria-label={t('agent.engineLabel')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {engines.map(({ engine }) => (
                  <SelectItem key={engine} value={engine}>
                    <EngineLabel engine={engine} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-4 py-2">
            <span className="shrink-0 text-[13px] text-muted-foreground">
              {t('agent.modelLabel')}
            </span>
            <ModelSelect
              value={settings.model}
              engine={settings.engine ?? undefined}
              catalog={catalog}
              align="end"
              triggerClassName={trigger}
              onChange={(model) => onChange({ model, reasoning: null })}
            />
          </div>
          <WooModelTiers settings={settings} onChange={onChange} />
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 px-1">
        {(!engines.length || showHint) && (
          <p className="min-w-48 flex-1 text-xs leading-relaxed text-muted-foreground">
            {engines.length ? t('wooSetup.modelHint') : t('agent.noEnabledEngine')}
          </p>
        )}
        <Button size="xs" variant="link" className="px-0" onClick={onManage}>
          {t('wooSetup.manage')}
        </Button>
      </div>
    </div>
  )
}
