import type { EngineModelOption } from '@cowoo/shared'

export function dedupeModels(options: readonly EngineModelOption[]): EngineModelOption[] {
  const seen = new Map<string, EngineModelOption>()
  for (const opt of options) {
    const id = opt.id.trim()
    if (!id) {
      continue
    }
    const existing = seen.get(id)
    if (!existing) {
      seen.set(id, {
        ...opt,
        id,
        label: opt.label.trim() || id,
        ...(opt.description ? { description: opt.description } : {}),
        ...(opt.contextWindow ? { contextWindow: opt.contextWindow } : {})
      })
      continue
    }
    // Enrich an earlier bare entry when a later source supplies label, description, or contextWindow.
    if (existing.label === id && opt.label.trim() && opt.label.trim() !== id) {
      existing.label = opt.label.trim()
    }
    if (!existing.description && opt.description) {
      existing.description = opt.description
    }
    if (opt.reasoningLevels) {
      existing.reasoningLevels = opt.reasoningLevels
      existing.defaultReasoning = opt.defaultReasoning
    }
    if (!existing.contextWindow && opt.contextWindow) {
      existing.contextWindow = opt.contextWindow
    }
  }
  return Array.from(seen.values())
}

export function parsePositiveInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.floor(value)
  }
  if (typeof value === 'string') {
    const parsed = Number.parseInt(value.trim(), 10)
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed
    }
  }
  return undefined
}
