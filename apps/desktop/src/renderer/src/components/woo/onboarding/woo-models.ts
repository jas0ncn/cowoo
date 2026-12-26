import type {
  WooSettings,
  EngineKind,
  EngineModelCatalog,
  EngineProbeStatus,
  AllEngineCliSettings
} from '@cowoo/shared'
import { agentPermissionModes, supportsWooReview } from '@cowoo/shared'

type Catalogs = Partial<Record<EngineKind, EngineModelCatalog>>
export function enabledEngines(probes: EngineProbeStatus[], settings: AllEngineCliSettings) {
  return probes.filter((p) => p.available && !p.compatibilityIssue && settings[p.engine]?.enabled)
}

export function wooReady(saved: WooSettings, engines: EngineProbeStatus[], catalogs: Catalogs) {
  if (!saved.engine || !engines.some((p) => p.engine === saved.engine)) return false
  const catalog = catalogs[saved.engine]
  const models = catalog?.models
  if (saved.reasoning && models?.length) {
    const model = models.find((m) => m.id === (saved.model ?? catalog?.defaultModel))
    if (
      model?.id !== saved.reasoning.model ||
      !model.reasoningLevels?.includes(saved.reasoning.effort)
    )
      return false
  }
  return (
    agentPermissionModes(saved.engine).includes(saved.permissionMode) &&
    (!saved.model || !models?.length || models.some((m) => m.id === saved.model))
  )
}

const quick = /flash|haiku|luna|mini|lite/i
const deep = /opus|(?:^|[- /])pro\b|reasoner|thinking|\br1\b/i
export function tierModel(catalog: EngineModelCatalog | undefined, tier: 'quick' | 'deep') {
  const models = catalog?.models ?? []
  const title = (m: (typeof models)[number]) => [catalog?.engine, m.id, m.label].join(' ')
  const picked =
    tier === 'quick'
      ? (models.find((m) => /deepseek/i.test(title(m)) && /flash/i.test(title(m))) ??
        models.find((m) => quick.test(title(m))))
      : models.find((m) => deep.test(title(m)) && !quick.test(title(m)))
  return picked?.id
}

export function recommendWoo(engines: EngineProbeStatus[], catalogs: Catalogs) {
  const choices = engines.map(({ engine }) => {
    const catalog = catalogs[engine]
    const model = tierModel(catalog, 'quick') ?? null
    const name = [engine, model, catalog?.models.find((m) => m.id === model)?.label].join(' ')
    return {
      engine,
      model,
      rank: !model
        ? 3
        : /deepseek/i.test(name) && /flash/i.test(name)
          ? 0
          : /luna|haiku|flash/i.test(name)
            ? 1
            : 2
    }
  })
  return choices.toSorted((a, b) => a.rank - b.rank)[0]
}

export function wooEngineDefaults(engine: EngineKind, model: string | null = null) {
  return { engine, model, reasoning: null, permissionMode: 'full-access' } as const
}

export function chooseWooRuntime(
  selection: WooSettings | undefined,
  saved: WooSettings | undefined,
  engines: EngineProbeStatus[],
  catalogs: Catalogs,
  preferReview = false
): WooSettings | undefined {
  if (!saved) return
  if (selection && wooReady(selection, engines, catalogs)) return selection
  if (wooReady(saved, engines, catalogs)) return saved
  const compatible = preferReview ? engines.filter((p) => supportsWooReview(p.engine)) : []
  const pick = recommendWoo(compatible.length ? compatible : engines, catalogs)
  if (pick)
    return {
      ...saved,
      ...wooEngineDefaults(pick.engine, pick.model),
      ...(pick.engine === saved.engine &&
        agentPermissionModes(pick.engine).includes(saved.permissionMode) && {
          permissionMode: saved.permissionMode
        })
    }
}
