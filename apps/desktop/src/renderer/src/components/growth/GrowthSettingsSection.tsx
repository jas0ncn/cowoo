import type { DistillationEngineMode, EngineKind } from '@cowoo/shared'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { EngineLabel } from '@/components/agents/EngineLabel'
import { ModelSelect } from '@/components/agents/ModelSelect'
import { SettingsGroup, SettingsRow, SettingsSection } from '@/components/settings/SettingsGroup'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { clampIdleMinutes, useGrowthSettings } from './use-growth-settings'

const ENGINE_MODES: readonly DistillationEngineMode[] = [
  'agent_default',
  'auto_lightweight',
  'custom'
]

export function GrowthSettingsSection() {
  const { t } = useTranslation()
  const engines = useEngineSettingsStore((s) => s.engines)
  const engineSettings = useEngineSettingsStore((s) => s.engineSettings)
  const modelCatalogs = useEngineSettingsStore((s) => s.modelCatalogs)
  const { daemon, settings, idleDraft, setIdleDraft, loading, saving, error, commitPatch } =
    useGrowthSettings()

  const availableEngines = useMemo(
    () =>
      engines.filter((item) => item.available && (engineSettings[item.engine]?.enabled ?? true)),
    [engines, engineSettings]
  )

  const handleEngineModeChange = (mode: DistillationEngineMode) => {
    if (mode === 'custom') {
      const fallbackEngine =
        settings.customEngine ?? availableEngines[0]?.engine ?? engines[0]?.engine ?? null
      void commitPatch({
        engineMode: mode,
        customEngine: fallbackEngine,
        customModel: settings.customEngine === fallbackEngine ? settings.customModel : null
      })
      return
    }
    void commitPatch({ engineMode: mode })
  }

  const commitIdleWindow = () => {
    const next = clampIdleMinutes(idleDraft, settings.idleWindowMinutes)
    setIdleDraft(String(next))
    if (next !== settings.idleWindowMinutes) {
      void commitPatch({ idleWindowMinutes: next })
    }
  }

  const activeCustomEngine = settings.customEngine ?? availableEngines[0]?.engine ?? null
  const customCatalog = activeCustomEngine ? modelCatalogs[activeCustomEngine] : undefined

  return (
    <SettingsSection title={t('growth.settingsTitle', 'Compounding Growth')}>
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      <SettingsGroup title={t('growth.settingsDistillationGroup', 'Sleep-Time Distillation')}>
        <SettingsRow
          label={t('growth.autoDistillLabel', 'Automatic background distillation')}
          description={t(
            'growth.autoDistillHint',
            'Silently extract reusable memories and skills after corrections or substantive thread archives.'
          )}
          control={
            <Switch
              aria-label={t('growth.autoDistillLabel', 'Automatic background distillation')}
              checked={settings.autoDistillEnabled}
              disabled={loading || saving || !daemon}
              onCheckedChange={(checked) => void commitPatch({ autoDistillEnabled: checked })}
            />
          }
        />
        <SettingsRow
          label={t('growth.idleWindowLabel', 'Quiet window (minutes)')}
          description={t(
            'growth.idleWindowHint',
            'Wait time after the last correction before batching pending signals into a distillation run (1–240).'
          )}
          control={
            <Input
              type="number"
              min={1}
              max={240}
              aria-label={t('growth.idleWindowLabel', 'Quiet window (minutes)')}
              disabled={loading || saving || !daemon || !settings.autoDistillEnabled}
              value={idleDraft}
              onChange={(event) => setIdleDraft(event.target.value)}
              onBlur={commitIdleWindow}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitIdleWindow()
              }}
              className="w-24 text-right tabular-nums"
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup title={t('growth.settingsModelGroup', 'Distillation Model')}>
        <SettingsRow
          label={t('growth.engineModeLabel', 'Engine selection')}
          description={t(
            'growth.engineModeHint',
            'Choose whether background distillation reuses each agent’s engine, picks a lightweight model, or uses a fixed custom model.'
          )}
          control={
            <Select
              value={settings.engineMode}
              disabled={loading || saving || !daemon}
              onValueChange={(value) => handleEngineModeChange(value as DistillationEngineMode)}
            >
              <SelectTrigger
                aria-label={t('growth.engineModeLabel', 'Engine selection')}
                className="min-w-[210px]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ENGINE_MODES.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {t(`growth.engineMode_${mode}`, mode)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />

        {settings.engineMode === 'custom' && (
          <>
            <SettingsRow
              label={t('growth.customEngineLabel', 'Custom engine')}
              control={
                <Select
                  value={activeCustomEngine ?? ''}
                  disabled={loading || saving || !daemon || availableEngines.length === 0}
                  onValueChange={(value) =>
                    void commitPatch({ customEngine: value as EngineKind, customModel: null })
                  }
                >
                  <SelectTrigger
                    aria-label={t('growth.customEngineLabel', 'Custom engine')}
                    className="min-w-[210px]"
                  >
                    <SelectValue placeholder={t('agent.noEnabledEngine', 'No engine available')} />
                  </SelectTrigger>
                  <SelectContent>
                    {availableEngines.map((item) => (
                      <SelectItem key={item.engine} value={item.engine}>
                        <EngineLabel engine={item.engine} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              }
            />
            <SettingsRow
              label={t('growth.customModelLabel', 'Custom model')}
              control={
                <div className="w-[210px]">
                  <ModelSelect
                    value={settings.customModel}
                    catalog={customCatalog}
                    disabled={loading || saving || !daemon || !activeCustomEngine}
                    align="end"
                    onChange={(model) => void commitPatch({ customModel: model })}
                  />
                </div>
              }
            />
          </>
        )}
      </SettingsGroup>
    </SettingsSection>
  )
}
