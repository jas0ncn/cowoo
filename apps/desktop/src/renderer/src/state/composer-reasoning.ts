import type { Agent, EngineModelCatalog, TurnReasoning } from '@cowoo/shared'
import { create } from 'zustand'
import { useEngineSettingsStore } from './engine-settings-store'

export const useComposerEfforts = create<Record<string, string | undefined>>(() => ({}))

export function setComposerEffort(key: string, effort: string | undefined): void {
  useComposerEfforts.setState({ [key]: effort })
}

export function composerReasoningModel(
  agent: Agent,
  catalog: EngineModelCatalog | undefined,
  draftKey: string,
  engineDefault: string | null
) {
  const modelId = agent.model ?? engineDefault ?? catalog?.defaultModel
  const model = catalog?.models.find((option) => option.id === modelId)
  return { model, key: JSON.stringify([draftKey, agent.id, modelId]) }
}

export function selectedTurnReasoning(agent: Agent, draftKey: string): TurnReasoning | undefined {
  const settings = useEngineSettingsStore.getState()
  const { model, key } = composerReasoningModel(
    agent,
    settings.modelCatalogs[agent.engine],
    draftKey,
    settings.engineSettings[agent.engine]?.defaultModel ?? null
  )
  const effort = useComposerEfforts.getState()[key]
  return effort && model?.reasoningLevels?.includes(effort)
    ? { model: model.id, effort }
    : undefined
}

export function selectedReasoningByAgent(
  agents: readonly Agent[],
  draftKey: string
): Record<string, TurnReasoning> | undefined {
  const entries = agents.flatMap((agent) => {
    const reasoning = selectedTurnReasoning(agent, draftKey)
    return reasoning ? [[agent.id, reasoning] as const] : []
  })
  return entries.length ? Object.fromEntries(entries) : undefined
}
