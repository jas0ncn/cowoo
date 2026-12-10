import type {
  Agent,
  EngineKind,
  EngineModelCatalog,
  EngineModelOption,
  EngineQuotaSnapshot,
  GrowthSettings
} from '@cowoo/shared'

export type DistillationModelSource = 'agent_default' | 'auto_lightweight' | 'custom' | 'fallback'

export interface DistillationTarget {
  readonly engine: EngineKind
  readonly model: string | null
  readonly effort?: string
  readonly source: DistillationModelSource
}

export interface ResolveDistillationTargetInput {
  readonly agent: Pick<Agent, 'engine' | 'model' | 'reasoning'>
  readonly settings: Pick<GrowthSettings, 'engineMode' | 'customEngine' | 'customModel'>
  readonly catalogs?:
    | Partial<Record<EngineKind, EngineModelCatalog>>
    | readonly EngineModelCatalog[]
  readonly quotas?: readonly EngineQuotaSnapshot[] | Partial<Record<string, EngineQuotaSnapshot>>
}

const BALANCED_LIGHTWEIGHT_TOKENS = new Set(['haiku', 'mini', 'flash'])
const OTHER_LIGHTWEIGHT_TOKENS = new Set(['fast', 'small', 'spark'])
const ULTRA_LIGHTWEIGHT_TOKENS = new Set(['nano', 'lite'])
const PRERELEASE_TOKENS = new Set(['preview', 'alpha', 'beta', 'exp', 'experimental'])
const INACTIVE_REASONING_LEVELS = new Set(['none', 'off', 'disabled'])
const REASONING_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const
const QUOTA_REMAINING_THRESHOLD_PERCENT = 5

interface ParsedVersion {
  readonly parts: readonly number[]
  readonly dateStamp: number
}

interface LightweightCandidate {
  readonly engine: EngineKind
  readonly option: EngineModelOption
  readonly tier: number
  readonly version: ParsedVersion
  readonly isPrerelease: boolean
}

function tokenizeModelText(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

function parseVersionTokens(tokens: readonly string[]): ParsedVersion {
  const parts: number[] = []
  let dateStamp = 0

  for (const token of tokens) {
    if (/^(?:19|20)\d{6}$/.test(token)) {
      dateStamp = Math.max(dateStamp, Number(token))
      continue
    }
    if (/^\d{1,4}$/.test(token)) {
      parts.push(Number(token))
      continue
    }
    const prefixed = /^v(\d{1,4})$/.exec(token)
    if (prefixed) {
      parts.push(Number(prefixed[1]))
    }
  }

  if (parts.length === 0) {
    for (const token of tokens) {
      const leading = /^(\d{1,3})[a-z]+$/.exec(token)
      if (leading) {
        parts.push(Number(leading[1]))
      }
    }
  }

  return { parts, dateStamp }
}

function parseModelVersion(option: EngineModelOption): ParsedVersion {
  const fromId = parseVersionTokens(tokenizeModelText(option.id))
  if (fromId.parts.length > 0 || fromId.dateStamp > 0) {
    return fromId
  }
  return parseVersionTokens(tokenizeModelText(option.label))
}

function classifyLightweightTier(tokens: readonly string[]): number {
  let hasBalanced = false
  let hasOther = false
  let hasUltraLight = false

  for (const token of tokens) {
    if (ULTRA_LIGHTWEIGHT_TOKENS.has(token)) {
      hasUltraLight = true
    } else if (BALANCED_LIGHTWEIGHT_TOKENS.has(token)) {
      hasBalanced = true
    } else if (OTHER_LIGHTWEIGHT_TOKENS.has(token)) {
      hasOther = true
    }
  }

  if (!hasBalanced && !hasOther && !hasUltraLight) return 0
  // Rank balanced lightweight (haiku/mini/flash) ahead of nano/lite variants like flash-lite.
  if (hasUltraLight) return 1
  if (hasBalanced) return 3
  return 2
}

function evaluateLightweightCandidate(
  engine: EngineKind,
  option: EngineModelOption
): LightweightCandidate | null {
  const idTokens = tokenizeModelText(option.id)
  const labelTokens = tokenizeModelText(option.label)
  const combinedTokens = [...idTokens, ...labelTokens]
  const tier = classifyLightweightTier(combinedTokens)
  if (tier === 0) return null

  return {
    engine,
    option,
    tier,
    version: parseModelVersion(option),
    isPrerelease: combinedTokens.some((token) => PRERELEASE_TOKENS.has(token))
  }
}

function compareNumberArraysDesc(a: readonly number[], b: readonly number[]): number {
  const length = Math.max(a.length, b.length)
  for (let i = 0; i < length; i++) {
    const diff = (b[i] ?? 0) - (a[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

function compareLightweightCandidates(a: LightweightCandidate, b: LightweightCandidate): number {
  if (b.tier !== a.tier) return b.tier - a.tier
  const versionDiff = compareNumberArraysDesc(a.version.parts, b.version.parts)
  if (versionDiff !== 0) return versionDiff
  if (b.version.dateStamp !== a.version.dateStamp) {
    return b.version.dateStamp - a.version.dateStamp
  }
  if (a.isPrerelease !== b.isPrerelease) {
    return a.isPrerelease ? 1 : -1
  }
  return a.option.id.localeCompare(b.option.id)
}

function normalizeCatalogs(
  catalogs: ResolveDistillationTargetInput['catalogs']
): EngineModelCatalog[] {
  if (!catalogs) return []
  if (Array.isArray(catalogs)) return [...catalogs]
  return Object.values(catalogs).filter((catalog): catalog is EngineModelCatalog =>
    Boolean(catalog)
  )
}

function findQuotaSnapshot(
  engine: EngineKind,
  quotas: ResolveDistillationTargetInput['quotas']
): EngineQuotaSnapshot | undefined {
  if (!quotas) return undefined
  if (Array.isArray(quotas)) {
    return quotas.find((snapshot) => snapshot.engine === engine)
  }
  return (quotas as Partial<Record<string, EngineQuotaSnapshot>>)[engine]
}

export function isEngineQuotaExhausted(
  engine: EngineKind,
  quotas: ResolveDistillationTargetInput['quotas']
): boolean {
  const snapshot = findQuotaSnapshot(engine, quotas)
  if (!snapshot) return false
  if (snapshot.status === 'unavailable') return true
  if (
    snapshot.errorCode === 'rate_limited' ||
    snapshot.errorCode === 'missing_credentials' ||
    snapshot.errorCode === 'token_expired'
  ) {
    return true
  }
  if (snapshot.session && 100 - snapshot.session.usedPercent <= QUOTA_REMAINING_THRESHOLD_PERCENT) {
    return true
  }
  if (snapshot.weekly && 100 - snapshot.weekly.usedPercent <= QUOTA_REMAINING_THRESHOLD_PERCENT) {
    return true
  }
  if (
    snapshot.buckets.length > 0 &&
    snapshot.buckets.every(
      (bucket) => 100 - bucket.usedPercent <= QUOTA_REMAINING_THRESHOLD_PERCENT
    )
  ) {
    return true
  }
  return false
}

export function selectLowestActiveReasoning(option?: EngineModelOption): string | undefined {
  const levels = option?.reasoningLevels
  if (!levels || levels.length === 0) return undefined

  const active = levels.filter(
    (level) => !INACTIVE_REASONING_LEVELS.has(level.trim().toLowerCase())
  )
  if (active.length === 0) return undefined

  const exactLow = active.find((level) => level.trim().toLowerCase() === 'low')
  if (exactLow) return exactLow

  const ranked = [...active].toSorted((a, b) => {
    const rankA = REASONING_ORDER.indexOf(
      a.trim().toLowerCase() as (typeof REASONING_ORDER)[number]
    )
    const rankB = REASONING_ORDER.indexOf(
      b.trim().toLowerCase() as (typeof REASONING_ORDER)[number]
    )
    const normalizedA = rankA === -1 ? REASONING_ORDER.length : rankA
    const normalizedB = rankB === -1 ? REASONING_ORDER.length : rankB
    return normalizedA - normalizedB
  })

  return ranked[0]
}

function findModelOption(
  catalog: EngineModelCatalog | undefined,
  modelId: string | null
): EngineModelOption | undefined {
  if (!catalog) return undefined
  const effectiveModel = modelId ?? catalog.defaultModel
  if (!effectiveModel) return undefined
  return catalog.models.find((option) => option.id === effectiveModel)
}

function resolveAgentDefaultTarget(
  agent: ResolveDistillationTargetInput['agent'],
  catalogs: readonly EngineModelCatalog[],
  source: 'agent_default' | 'fallback' = 'agent_default'
): DistillationTarget {
  const catalog = catalogs.find((entry) => entry.engine === agent.engine)
  const option = findModelOption(catalog, agent.model)
  const effort = selectLowestActiveReasoning(option)
  return {
    engine: agent.engine,
    model: agent.model,
    ...(effort ? { effort } : {}),
    source
  }
}

export function resolveDistillationTarget(
  input: ResolveDistillationTargetInput
): DistillationTarget {
  const catalogs = normalizeCatalogs(input.catalogs)

  if (input.settings.engineMode === 'custom' && input.settings.customEngine) {
    const customEngine = input.settings.customEngine
    const catalog = catalogs.find((entry) => entry.engine === customEngine)
    const customModel = input.settings.customModel ?? catalog?.defaultModel ?? null
    const option = findModelOption(catalog, customModel)
    const effort = selectLowestActiveReasoning(option)
    return {
      engine: customEngine,
      model: customModel,
      ...(effort ? { effort } : {}),
      source: 'custom'
    }
  }

  if (input.settings.engineMode === 'auto_lightweight') {
    const ownCatalog = catalogs.find((entry) => entry.engine === input.agent.engine)
    if (ownCatalog && !isEngineQuotaExhausted(ownCatalog.engine, input.quotas)) {
      const ownCandidates = ownCatalog.models
        .map((option) => evaluateLightweightCandidate(ownCatalog.engine, option))
        .filter((candidate): candidate is LightweightCandidate => candidate !== null)
        .toSorted(compareLightweightCandidates)

      const bestOwn = ownCandidates[0]
      if (bestOwn) {
        const effort = selectLowestActiveReasoning(bestOwn.option)
        return {
          engine: bestOwn.engine,
          model: bestOwn.option.id,
          ...(effort ? { effort } : {}),
          source: 'auto_lightweight'
        }
      }
    }

    const crossEngineCandidates = catalogs
      .filter(
        (catalog) =>
          catalog.engine !== input.agent.engine &&
          !isEngineQuotaExhausted(catalog.engine, input.quotas)
      )
      .flatMap((catalog) =>
        catalog.models
          .map((option) => evaluateLightweightCandidate(catalog.engine, option))
          .filter((candidate): candidate is LightweightCandidate => candidate !== null)
      )
      .toSorted(compareLightweightCandidates)

    const bestOther = crossEngineCandidates[0]
    if (bestOther) {
      const effort = selectLowestActiveReasoning(bestOther.option)
      return {
        engine: bestOther.engine,
        model: bestOther.option.id,
        ...(effort ? { effort } : {}),
        source: 'auto_lightweight'
      }
    }

    return resolveAgentDefaultTarget(input.agent, catalogs, 'fallback')
  }

  return resolveAgentDefaultTarget(input.agent, catalogs, 'agent_default')
}
