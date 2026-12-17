import type { Agent } from '@cowoo/shared'
import { ModelSelect } from '@/components/agents/ModelSelect'
import { modelReasoningControl } from '@/components/agents/model-reasoning'
import {
  composerReasoningModel,
  setComposerEffort,
  useComposerEfforts
} from '@/state/composer-reasoning'
import { useEngineSettingsStore } from '@/state/engine-settings-store'

export function ComposerModelPicker({
  agent,
  draftKey,
  onChange
}: {
  agent: Agent
  draftKey: string
  onChange(agent: Agent, model: string | null): void
}) {
  const catalog = useEngineSettingsStore((s) => s.modelCatalogs[agent.engine])
  const engineDefault = useEngineSettingsStore(
    (s) => s.engineSettings[agent.engine]?.defaultModel ?? null
  )
  const engineReasoning = useEngineSettingsStore(
    (s) => s.engineSettings[agent.engine]?.defaultReasoning
  )
  const { model, key } = composerReasoningModel(agent, catalog, draftKey, engineDefault)
  const chosen = useComposerEfforts((s) => s[key])
  const effectiveCatalog = catalog
    ? { ...catalog, defaultModel: engineDefault ?? catalog.defaultModel }
    : engineDefault
      ? { engine: agent.engine, defaultModel: engineDefault, models: [] }
      : undefined
  const reasoning = modelReasoningControl(
    agent.engine,
    agent.model,
    effectiveCatalog,
    chosen && model ? { model: model.id, effort: chosen } : null,
    [agent.reasoning, engineReasoning],
    (value) => setComposerEffort(key, value?.effort)
  )
  return (
    <ModelSelect
      value={agent.model}
      catalog={effectiveCatalog}
      engine={agent.engine}
      reasoning={reasoning}
      align="end"
      side="top"
      onChange={(nextModel) => onChange(agent, nextModel)}
      triggerClassName="h-7 w-auto max-w-[260px] border-none bg-transparent px-2.5 text-[13px] font-medium text-muted-foreground shadow-none hover:bg-accent hover:text-foreground"
    />
  )
}
