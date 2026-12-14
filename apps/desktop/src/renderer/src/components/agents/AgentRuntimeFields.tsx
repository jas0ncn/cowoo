import {
  agentPermissionModes,
  defaultAgentPermission,
  type AgentPermissionMode,
  type EngineKind,
  type EngineModelCatalog
} from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { PermissionOptionLabel } from '@/components/thread/PermissionOptionLabel'
import { FormField } from '@/components/ui/form-field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { EngineLabel } from './EngineLabel'
import { ModelSelect } from './ModelSelect'
import type { ModelReasoning } from './ModelReasoningOptions'

const DEFAULT_PERMISSION = 'default'

export function AgentRuntimeFields({
  selectedEngine,
  selectEngine,
  options,
  model,
  selectModel,
  modelReasoning,
  catalog,
  permissionMode,
  setPermissionMode,
  explicitPermission = false,
  enginePlaceholder
}: {
  readonly selectedEngine: EngineKind | undefined
  readonly selectEngine: (engine: EngineKind) => void
  readonly options: readonly { readonly engine: EngineKind }[]
  readonly model: string | null
  readonly selectModel: (model: string | null) => void
  readonly modelReasoning: ModelReasoning | undefined
  readonly catalog: EngineModelCatalog | undefined
  readonly explicitPermission?: boolean
  readonly enginePlaceholder?: string
  readonly permissionMode?: AgentPermissionMode | null
  readonly setPermissionMode?: (mode: AgentPermissionMode | null) => void
}) {
  const { t } = useTranslation()
  const autoApprove = useEngineSettingsStore((s) =>
    selectedEngine ? (s.engineSettings[selectedEngine]?.autoApprove ?? true) : true
  )
  const engineDefault = useEngineSettingsStore((s) =>
    selectedEngine
      ? s.engines.find((entry) => entry.engine === selectedEngine)?.defaultPermissionMode
      : undefined
  )
  const fallback = selectedEngine
    ? defaultAgentPermission(selectedEngine, autoApprove, engineDefault)
    : null

  return (
    <div className="grid gap-3 @sm:grid-cols-2 @xl:grid-cols-3">
      <FormField label={t('agent.engineLabel')}>
        <Select
          value={selectedEngine ?? ''}
          disabled={!options.length}
          onValueChange={(v) => selectEngine(v as EngineKind)}
        >
          <SelectTrigger
            className="w-full min-w-0 [&>span:first-child]:flex [&>span:first-child]:min-w-0 [&>span:first-child]:items-center"
            aria-label={t('agent.engineLabel')}
          >
            <SelectValue placeholder={enginePlaceholder ?? t('agent.noEnabledEngine')} />
          </SelectTrigger>
          <SelectContent>
            {options.map((e) => (
              <SelectItem key={e.engine} value={e.engine}>
                <EngineLabel engine={e.engine} />
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      <FormField label={t('agent.modelLabel')}>
        <ModelSelect
          value={model}
          catalog={catalog}
          engine={selectedEngine}
          reasoning={modelReasoning}
          disabled={!selectedEngine}
          onChange={selectModel}
          align="end"
          triggerClassName="min-w-0 [&>span:first-child]:truncate"
        />
      </FormField>
      {setPermissionMode && selectedEngine && fallback && (
        <FormField label={t('permissions.title')}>
          <Select
            value={permissionMode ?? DEFAULT_PERMISSION}
            onValueChange={(value) =>
              setPermissionMode(
                value === DEFAULT_PERMISSION ? null : (value as AgentPermissionMode)
              )
            }
          >
            <SelectTrigger className="w-full min-w-0" aria-label={t('permissions.title')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {!explicitPermission && (
                <SelectItem value={DEFAULT_PERMISSION}>
                  {t('permissions.engineDefault', {
                    mode: t(`permissions.${fallback}`),
                    defaultValue: 'Engine default ({{mode}})'
                  })}
                </SelectItem>
              )}
              {agentPermissionModes(selectedEngine).map((mode) => (
                <SelectItem key={mode} value={mode}>
                  <PermissionOptionLabel mode={mode} label={t(`permissions.${mode}`)} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      )}
    </div>
  )
}
