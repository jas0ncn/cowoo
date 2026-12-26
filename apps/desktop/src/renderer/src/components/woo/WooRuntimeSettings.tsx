import { enabledEngines, wooEngineDefaults } from './onboarding/woo-models'
import { WooModelTiers } from './onboarding/WooEnginePicker'
import {
  supportsWooReview,
  agentPermissionModes,
  defaultAgentPermission,
  type WooSettings
} from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { AgentRuntimeFields } from '@/components/agents/AgentRuntimeFields'
import { modelReasoningControl } from '@/components/agents/model-reasoning'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { useEngineSettingsStore } from '@/state/engine-settings-store'

export function WooRuntimeSettings({
  settings,
  onChange
}: {
  settings: WooSettings
  onChange: (patch: Partial<WooSettings>) => void
}) {
  const { t } = useTranslation()
  const { engine, model, reasoning, permissionMode } = settings
  const probes = useEngineSettingsStore((s) => s.engines)
  const catalog = useEngineSettingsStore((s) => (engine ? s.modelCatalogs[engine] : undefined))
  const allEngineSettings = useEngineSettingsStore((s) => s.engineSettings)
  const defaultPermission = engine
    ? defaultAgentPermission(engine, allEngineSettings[engine]?.autoApprove ?? true)
    : null
  const options = enabledEngines(probes, allEngineSettings)
  const unavailable = engine !== null && !options.some((option) => option.engine === engine)
  const invalidModel =
    model !== null &&
    Boolean(catalog?.models.length) &&
    !catalog?.models.some((item) => item.id === model)
  const invalidPermission =
    engine !== null && !agentPermissionModes(engine).includes(permissionMode)
  const modelReasoning = modelReasoningControl(model, catalog, reasoning, [], (next) =>
    onChange({ reasoning: next })
  )

  return (
    <SettingsGroup title={t('woo.runtime', 'Runtime')}>
      <div className="@container space-y-2 py-3">
        <AgentRuntimeFields
          selectedEngine={engine ?? undefined}
          selectEngine={(next) => {
            if (next !== engine) {
              onChange(wooEngineDefaults(next))
            }
          }}
          options={unavailable ? [{ engine }, ...options] : options}
          enginePlaceholder={options.length ? t('woo.selectEngine', 'Select an engine') : undefined}
          model={model}
          selectModel={(next) => {
            if (next !== model) onChange({ model: next, reasoning: null })
          }}
          modelReasoning={modelReasoning}
          catalog={catalog}
          permissionMode={permissionMode}
          setPermissionMode={(next) => {
            if (next) onChange({ permissionMode: next })
          }}
          explicitPermission
        />
        <WooModelTiers compact settings={settings} onChange={onChange} />
        {defaultPermission && (
          <p className="text-xs text-muted-foreground">
            {t('permissions.engineDefault', {
              mode: t(`permissions.${defaultPermission}`),
              defaultValue: 'Engine default ({{mode}})'
            })}
          </p>
        )}
        {engine && !unavailable && !supportsWooReview(engine) && (
          <p role="status" className="text-xs text-muted-foreground">
            {t('habits.reviewEngine')}
          </p>
        )}
        {unavailable && (
          <p role="alert" className="text-xs text-destructive">
            {t(
              'woo.engineUnavailable',
              'This engine is unavailable. Enable it in Agent Engines or select another engine.'
            )}
          </p>
        )}
        {invalidModel && (
          <p role="alert" className="text-xs text-destructive">
            {t(
              'woo.modelUnavailable',
              'This model is missing from the engine catalog. Select an available model.'
            )}
          </p>
        )}
        {invalidPermission && (
          <p role="alert" className="text-xs text-destructive">
            {t(
              'woo.permissionUnavailable',
              'This engine does not support the saved permission mode. Select a supported mode.'
            )}
          </p>
        )}
        {reasoning && !modelReasoning?.value ? (
          <p role="alert" className="text-xs text-destructive">
            {t(
              'woo.reasoningUnavailable',
              'This model does not support the saved thinking level. Select a supported level or clear it.'
            )}{' '}
            <button
              type="button"
              className="underline"
              onClick={() => onChange({ reasoning: null })}
            >
              {t('woo.clearReasoning', 'Use default')}
            </button>
          </p>
        ) : (
          engine &&
          !modelReasoning && (
            <p className="text-xs text-muted-foreground">
              {t(
                'woo.reasoningDefaultOnly',
                'The selected model uses the engine’s default thinking level.'
              )}
            </p>
          )
        )}
      </div>
    </SettingsGroup>
  )
}
