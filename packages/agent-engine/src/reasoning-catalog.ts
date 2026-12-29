import type { EngineModelCatalog, TurnReasoning } from '@cowoo/shared'

type CatalogEngine = 'codex' | 'trae' | 'pi'
const snapshots = new Map<CatalogEngine, EngineModelCatalog>()

export function cacheReasoningCatalog(engine: CatalogEngine, catalog?: EngineModelCatalog) {
  if (catalog) snapshots.set(engine, catalog)
  else snapshots.delete(engine)
}

export function reasoningCatalog(
  engine: CatalogEngine,
  local?: EngineModelCatalog
): EngineModelCatalog {
  const snapshot = snapshots.get(engine)
  if (!snapshot) return local ?? { engine, defaultModel: null, models: [] }
  if (!local) return snapshot

  // A refreshed model replaces all its old efforts, even when it now supports none.
  const models = new Map(local.models.map((option) => [option.id, option]))
  for (const option of snapshot.models) {
    models.set(option.id, {
      ...models.get(option.id),
      ...option,
      reasoningLevels: option.reasoningLevels,
      defaultReasoning: option.defaultReasoning
    })
  }
  return {
    engine,
    defaultModel: snapshot.defaultModel ?? local.defaultModel,
    models: [...models.values()]
  }
}

export function resolveCatalogReasoning(
  catalog: EngineModelCatalog,
  model: string | null,
  preferences: readonly (TurnReasoning | null | undefined)[]
): { model: string | null; effort?: string } {
  const effectiveModel = model ?? catalog.defaultModel
  // Some CLI caches list capabilities without identifying a default. Pin the validated pair.
  for (const preference of preferences) {
    if (!preference || (effectiveModel !== null && preference.model !== effectiveModel)) continue
    const option = catalog.models.find((entry) => entry.id === preference.model)
    if (option?.reasoningLevels?.includes(preference.effort)) {
      return { model: preference.model, effort: preference.effort }
    }
  }
  return { model }
}
