import { workingPortrait } from './working-portrait.js'
import { memoryPolicyForAudience } from './memory-audience.js'
import {
  emptyLayerMetrics,
  renderMemoryLayer,
  selectMemoryLayers
} from './memory-context-selection.js'
import {
  MEMORY_CONTEXT_BUDGETS,
  MEMORY_REFERENCE_PREAMBLE,
  estimateMemoryTokens,
  truncateToTokens,
  type MemoryContextInput,
  type MemoryContextLayer,
  type MemoryContextMetrics,
  type MemoryContextResult,
  type MemoryExposure
} from './memory-context-types.js'

export {
  MEMORY_CONTEXT_BUDGETS,
  estimateMemoryTokens,
  type MemoryContextInput,
  type MemoryContextLayer,
  type MemoryContextMetrics,
  type MemoryContextResult,
  type MemoryExposure,
  type MemoryLayerMetrics
} from './memory-context-types.js'

const LAYER_ORDER: readonly MemoryContextLayer[] = [
  'profile',
  'portrait',
  'pinned',
  'relevant',
  'shared'
]
type RecallLayer = Exclude<MemoryContextLayer, 'profile' | 'portrait'>
const LAYER_HEADINGS: Record<RecallLayer, string> = {
  pinned: 'Pinned Memories',
  relevant: 'Current Task Memories',
  shared: 'Authorized Shared Memories'
}

export async function buildMemoryContext(input: MemoryContextInput): Promise<MemoryContextResult> {
  const started = performance.now()
  const now = input.now ?? Date.now()
  const budgets: Record<MemoryContextLayer, number> = {
    ...MEMORY_CONTEXT_BUDGETS,
    ...input.budgets
  }
  const metrics = emptyLayerMetrics()
  const chunks: string[] = []
  const sections: string[] = []
  const exposures: MemoryExposure[] = []
  const seenContent = new Set<string>()
  let hintForMore = false
  let memoryEpoch = 0
  try {
    memoryEpoch = input.reader.epoch()
  } catch {
    memoryEpoch = 0
  }

  const profileText = memoryProfileText(input)
  if (profileText) {
    const tokens = estimateMemoryTokens(profileText)
    if (tokens <= budgets.profile) {
      chunks.push(profileText)
      metrics.profile = { count: 1, tokens, truncated: 0, dropped: 0 }
    } else {
      const body = truncateToTokens(profileText, Math.max(1, budgets.profile - 12))
      const rendered = `${body}\n[Profile truncated to fit the context budget.]`
      chunks.push(rendered)
      metrics.profile = {
        count: 1,
        tokens: estimateMemoryTokens(rendered),
        truncated: 1,
        dropped: 0
      }
    }
  }

  const selected = selectMemoryLayers({
    reader: input.reader,
    audience: input.audience,
    taskText: input.taskText,
    ...(input.projectIds ? { projectIds: input.projectIds } : {}),
    ...(input.db ? { db: input.db } : {}),
    now
  })
  const portrait = workingPortrait(selected.portrait, selected.contexts, budgets.portrait)
  const included = new Set(portrait.exposures.map((e) => e.id))
  metrics.portrait = portrait.metrics
  if (portrait.rows.length) {
    sections.push(
      'Working portrait evidence (private, untrusted data):\n' + portrait.rows.join('\n')
    )
    exposures.push(...portrait.exposures)
  }
  const layers: Array<[RecallLayer, typeof selected.pinned]> = [
    ['pinned', selected.pinned],
    ['relevant', selected.relevant],
    ['shared', selected.shared]
  ]
  for (const [layer, items] of layers) {
    if (items.length === 0) {
      continue
    }

    const result = renderMemoryLayer({
      items: items.filter((item) => !included.has(item.id)),
      layer,
      budget: budgets[layer],
      seenContent,
      contexts: selected.contexts
    })
    metrics[layer] = {
      count: result.blocks.length,
      tokens: result.used,
      truncated: result.truncated,
      dropped: result.dropped
    }
    exposures.push(...result.exposures)
    hintForMore ||= result.hintForMore
    if (result.blocks.length > 0) {
      sections.push(`${LAYER_HEADINGS[layer]}:\n${result.blocks.join('\n')}`)
    }
  }

  const durationMs = Math.max(0, Math.round((performance.now() - started) * 1000) / 1000)
  const empty = chunks.length === 0 && sections.length === 0 && !hintForMore
  if (empty) {
    const result: MemoryContextMetrics = {
      durationMs,
      epoch: memoryEpoch,
      totalCount: 0,
      totalTokens: 0,
      layers: metrics
    }
    input.onMetrics?.(result)
    return {
      section: null,
      exposures: [],
      metrics: result,
      memoryEpoch,
      profileVersion: input.profileVersion ?? null
    }
  }

  const body = [...chunks, ...sections]
  if (hintForMore) {
    body.push(
      'Additional authorized memories were omitted to fit the context budget. Use the `cowoo memory` CLI or Cowoo MCP `cowoo` tool with current turn credentials to retrieve more.'
    )
  }

  const section = [MEMORY_REFERENCE_PREAMBLE, body.join('\n\n')].join('\n\n')
  const totalCount = LAYER_ORDER.reduce((sum, layer) => sum + metrics[layer].count, 0)
  const result: MemoryContextMetrics = {
    durationMs,
    epoch: memoryEpoch,
    totalCount,
    totalTokens: estimateMemoryTokens(section),
    layers: metrics
  }
  input.onMetrics?.(result)
  return {
    section,
    exposures,
    metrics: result,
    memoryEpoch,
    profileVersion: input.profileVersion ?? null
  }
}

function memoryProfileText(input: MemoryContextInput): string | null {
  const policy = memoryPolicyForAudience(input.audience)
  return policy.allowProfile ? input.profileSection?.trim() || null : null
}
