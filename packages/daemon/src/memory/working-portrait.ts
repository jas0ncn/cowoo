import type { MemoryView } from '@cowoo/shared'
import { sensitiveFact, temporary, unsafeMemory } from '../woo/learning-evidence.js'
import {
  estimateMemoryTokens,
  type MemoryExposure,
  type MemoryExposureContext
} from './memory-context-types.js'

const priority = (item: MemoryView) =>
  'shared' in item ? 2 : item.source === 'inferred' || item.source === 'distilled' ? 1 : 0

// Only complete statements are useful here. Cutting off a qualifier can invert a preference.
export function workingPortrait(
  items: readonly MemoryView[],
  contexts: ReadonlyMap<string, MemoryExposureContext>,
  budget: number
) {
  const exposures: MemoryExposure[] = []
  const rows: string[] = []
  const seen = new Set<string>()
  let tokens = 0
  let dropped = 0
  let sharedCount = 0
  const ordered = items.toSorted(
    (a, b) =>
      priority(a) - priority(b) ||
      ('updatedAt' in b ? b.updatedAt : 0) - ('updatedAt' in a ? a.updatedAt : 0)
  )
  for (const item of ordered) {
    const context = contexts.get(item.id)
    const shared = 'shared' in item
    const topic = shared && context?.workingTopic
    if (!topic && item.kind !== 'preference' && item.kind !== 'constraint') continue
    if (!shared && (item.ownerType !== 'user' || item.pinned || item.status !== 'active')) continue
    const content = item.content.trim()
    if (
      !content ||
      content.length > 600 ||
      unsafeMemory(content) ||
      sensitiveFact(content) ||
      temporary(content)
    )
      continue
    const normalized = content.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ')
    if (seen.has(normalized)) continue
    const projectId = context?.projectId ?? (!shared ? item.projectId : undefined)
    const row = JSON.stringify({
      basis: shared
        ? 'shared observation'
        : item.source === 'inferred' || item.source === 'distilled'
          ? 'learned pattern'
          : 'owner record',
      scope: projectId ? 'project only: ' + projectId : 'general',
      kind: topic ? 'working style' : item.kind,
      content
    })
    const cost = estimateMemoryTokens(row) + 1
    if (cost > 150 || tokens + cost > budget || rows.length >= 6 || (shared && sharedCount >= 3)) {
      dropped++
      continue
    }
    if (shared) sharedCount++
    tokens += cost
    rows.push(row)
    seen.add(normalized)
    exposures.push({
      id: item.id,
      revision: item.revision,
      ...(shared && { shared: true as const }),
      ...(projectId && { projectId })
    })
  }
  return { rows, exposures, metrics: { tokens, count: rows.length, truncated: 0, dropped } }
}
