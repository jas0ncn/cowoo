import type { EngineModelCatalog, TurnReasoning } from '@cowoo/shared'
import type { ModelReasoning } from './ModelReasoningOptions'

export function modelReasoningControl(
  model: string | null,
  catalog: EngineModelCatalog | undefined,
  selected: TurnReasoning | null | undefined,
  inherited: readonly (TurnReasoning | null | undefined)[],
  onChange: (reasoning: TurnReasoning | null) => void
): ModelReasoning | undefined {
  const modelId = model ?? catalog?.defaultModel
  const option = catalog?.models.find((item) => item.id === modelId)
  const levels = option?.reasoningLevels
  if (!option || !levels?.length) return undefined
  const matches = (choice: TurnReasoning | null | undefined) =>
    choice?.model === option.id && levels.includes(choice.effort)
  const fallback =
    inherited.find(matches)?.effort ??
    (option.defaultReasoning && levels.includes(option.defaultReasoning)
      ? option.defaultReasoning
      : undefined)
  return {
    levels,
    value: matches(selected) ? selected?.effort : undefined,
    defaultValue: fallback,
    onChange: (effort) => onChange(effort ? { model: option.id, effort } : null)
  }
}
