import { currentWooPreference } from './memory-reader.js'
import type { MemoryView } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { memoryPolicyForAudience, type MemoryAudience } from './memory-audience.js'
import {
  estimateMemoryTokens,
  truncateToTokens,
  type MemoryContextLayer,
  type MemoryExposure,
  type MemoryExposureContext,
  type MemoryLayerMetrics
} from './memory-context-types.js'
import { collectOwnerCandidates } from './memory-owner-candidate-query.js'
import type { MemoryReader, MemoryReaderStore } from './memory-reader.js'

export type { MemoryExposureContext } from './memory-context-types.js'

const MAX_ENTRY_TOKENS = 320
const MAX_LIST_PAGES = 4
const MAX_SEARCH_TERMS = 8

export function normalizeMemoryText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim()
}

export function extractTaskTerms(taskText: string): string[] {
  const normalized = normalizeMemoryText(taskText)
  const terms = new Set<string>()
  for (const match of normalized.matchAll(/[a-z0-9_][a-z0-9_.-]{1,}/g)) {
    const term = (match[0] ?? '').replace(/^[._-]+|[._-]+$/g, '')
    if (term.length >= 3 && term.length <= 64) {
      terms.add(term)
    }
  }

  for (const match of normalized.matchAll(
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]{2,}/gu
  )) {
    const run = [...(match[0] ?? '')]
    if (run.length <= 6) {
      terms.add(run.join(''))
    }

    for (let index = 0; index < run.length - 1; index++) {
      terms.add(`${run[index] ?? ''}${run[index + 1] ?? ''}`)
    }
  }

  return [...terms].slice(0, MAX_SEARCH_TERMS)
}

function relevanceScore(item: MemoryView, terms: readonly string[]): number {
  if (terms.length === 0) {
    return 0
  }

  const title = normalizeMemoryText(item.title)
  const content = normalizeMemoryText(item.content)
  let score = 0
  for (const term of terms) {
    if (title.includes(term)) {
      score += 3
    }

    if (content.includes(term)) {
      score += 1
    }
  }

  return score
}

function isActiveAt(item: MemoryView, now: number): boolean {
  if ('shared' in item) {
    return item.expiresAt === null || item.expiresAt > now
  }

  return item.status === 'active' && (item.expiresAt === null || item.expiresAt > now)
}

function projectApplicability(item: MemoryView, audienceProjectId?: string): number {
  if (!audienceProjectId) {
    return 1
  }

  if ('shared' in item) {
    return 1
  }

  if (item.projectId === audienceProjectId) {
    return 2
  }

  return item.projectId === undefined ? 1 : 0
}

function collectVisible(
  reader: MemoryReaderStore,
  actor: MemoryReader,
  taskText: string,
  includeSearch: boolean
): MemoryView[] {
  const items = new Map<string, MemoryView>()
  const remember = (item: MemoryView) => {
    if (!items.has(item.id)) {
      items.set(item.id, item)
    }
  }

  for (let page = 0, offset = 0; page < MAX_LIST_PAGES; page++) {
    const result = reader.list(actor, { status: 'active', limit: 50, offset })
    for (const item of result.items) {
      remember(item)
    }

    if (result.nextOffset === null) {
      break
    }

    offset = result.nextOffset
  }

  if (includeSearch && actor.role !== 'denied' && actor.role !== 'desktop') {
    for (const term of extractTaskTerms(taskText).slice(0, 4)) {
      try {
        for (const item of reader.search(actor, term, { status: 'active', limit: 12 }).items) {
          remember(item)
        }
      } catch {
        // Search is an enrichment; the bounded visible listing remains authoritative.
      }
    }
  }

  return [...items.values()]
}

function collectForAudience(
  reader: MemoryReaderStore,
  audience: MemoryAudience,
  taskText: string,
  projectIds: readonly string[] | undefined
): { readonly items: MemoryView[]; readonly contexts: Map<string, MemoryExposureContext> } {
  const policy = memoryPolicyForAudience(audience)
  if (policy.actor.role === 'denied') {
    return { items: [], contexts: new Map() }
  }

  const collected = new Map<string, MemoryView>()
  const contexts = new Map<string, MemoryExposureContext>()
  const actorProjectId = 'projectId' in policy.actor ? policy.actor.projectId : undefined
  const actors: Array<{
    readonly actor: MemoryReader
    readonly projectId?: string
    readonly includeSearch: boolean
  }> = [
    {
      actor: policy.actor,
      ...(actorProjectId ? { projectId: actorProjectId } : {}),
      includeSearch: true
    }
  ]
  if (audience.kind === 'woo-owner') {
    for (const projectId of new Set(projectIds ?? [])) {
      if (projectId) {
        actors.push({
          actor: { role: 'woo', projectId },
          projectId,
          includeSearch: false
        })
      }
    }
  }

  for (const entry of actors) {
    for (const item of collectVisible(reader, entry.actor, taskText, entry.includeSearch)) {
      if (!collected.has(item.id)) {
        collected.set(item.id, item)
        contexts.set(item.id, entry.projectId ? { projectId: entry.projectId } : {})
      }
    }
  }

  return { items: [...collected.values()], contexts }
}

function compareRanked(
  left: { readonly item: MemoryView; readonly score: number },
  right: { readonly item: MemoryView; readonly score: number },
  audienceProjectId?: string
): number {
  const score = right.score - left.score
  if (score !== 0) {
    return score
  }

  const project =
    projectApplicability(right.item, audienceProjectId) -
    projectApplicability(left.item, audienceProjectId)
  if (project !== 0) {
    return project
  }

  return updatedAt(right.item) - updatedAt(left.item) || left.item.id.localeCompare(right.item.id)
}

function updatedAt(item: MemoryView): number {
  return 'updatedAt' in item ? item.updatedAt : 0
}

export interface SelectedMemoryLayers {
  readonly portrait: readonly MemoryView[]
  readonly pinned: readonly MemoryView[]
  readonly relevant: readonly MemoryView[]
  readonly shared: readonly MemoryView[]
  readonly contexts: ReadonlyMap<string, MemoryExposureContext>
}

export function selectMemoryLayers(input: {
  readonly reader: MemoryReaderStore
  readonly audience: MemoryAudience
  readonly taskText: string
  readonly projectIds?: readonly string[]
  readonly db?: DatabaseSync
  readonly now: number
}): SelectedMemoryLayers {
  const policy = memoryPolicyForAudience(input.audience)
  if (policy.actor.role === 'denied') {
    return { portrait: [], pinned: [], relevant: [], shared: [], contexts: new Map() }
  }

  const audienceProjectId = 'projectId' in input.audience ? input.audience.projectId : undefined
  const terms = extractTaskTerms(input.taskText)
  const collected =
    input.audience.kind === 'woo-owner' && input.db
      ? collectOwnerCandidates(input.reader, input.db, terms, input.now)
      : collectForAudience(input.reader, input.audience, input.taskText, input.projectIds)
  // Old inferences should not silently steer new decisions. Keep the source available for explicit lookup.
  const visible = collected.items.filter(
    (item) => input.audience.kind !== 'woo-owner' || currentWooPreference(item, input.now)
  )
  const ownPinned: MemoryView[] = []
  const ownRelevant: MemoryView[] = []
  const shared: MemoryView[] = []
  for (const item of visible) {
    if (!isActiveAt(item, input.now)) {
      continue
    }

    if ('shared' in item) {
      if (policy.allowSharedMemories) {
        shared.push(item)
      }

      continue
    }

    if (!policy.allowOwnMemories || policy.onlyShared) {
      continue
    }

    if (
      item.projectId &&
      input.audience.kind === 'project-agent' &&
      item.projectId !== input.audience.projectId
    ) {
      continue
    }

    if (item.pinned) {
      ownPinned.push(item)
    } else {
      ownRelevant.push(item)
    }
  }

  const pinned = ownPinned.toSorted((left, right) => {
    const project =
      projectApplicability(right, audienceProjectId) - projectApplicability(left, audienceProjectId)
    if (project !== 0) {
      return project
    }

    return updatedAt(right) - updatedAt(left) || left.id.localeCompare(right.id)
  })
  const rank = (items: readonly MemoryView[]) =>
    items
      .map((item) => ({ item, score: relevanceScore(item, terms) }))
      .filter(({ score }) => score > 0)
      .toSorted((left, right) => compareRanked(left, right, audienceProjectId))
      .map(({ item }) => item)

  return {
    portrait:
      input.audience.kind === 'woo-owner' && input.db
        ? visible.filter((item) => isActiveAt(item, input.now))
        : [],
    pinned,
    relevant: rank(ownRelevant),
    shared: rank(shared),
    contexts: collected.contexts
  }
}

function renderEntry(item: MemoryView, layer: MemoryContextLayer, maxTokens: number) {
  const shared = 'shared' in item
  const scope = shared
    ? 'scope=shared'
    : `scope=${item.ownerType === 'user' ? 'user-private' : 'agent-private'}`
  const applicability = !shared && item.projectId ? ` project=${item.projectId}` : ''
  const header = `- [Memory ${item.id} r${item.revision} | ${scope}${applicability} | kind=${item.kind} | form=${item.form}${!shared && item.pinned ? ' | pinned' : ''} | layer=${layer}]`
  const title = `  Title: ${item.title.replace(/\s+/g, ' ').trim()}`
  const base = `${header}\n${title}\n  Content: `
  const suffix = `\n  [Truncated; use cowoo memory get ${item.id} with current turn credentials for the full entry.]`
  const overhead = estimateMemoryTokens(base) + estimateMemoryTokens(suffix)
  const contentBudget = maxTokens - overhead - 4
  if (contentBudget < 4) {
    return null
  }

  const rawContent = item.content.replace(/\s+/g, ' ').trim()
  const content = truncateToTokens(rawContent, contentBudget)
  const truncated = content.length < rawContent.length
  return {
    text: `${base}${content}${truncated ? suffix : ''}`,
    truncated
  }
}

export function renderMemoryLayer(input: {
  readonly items: readonly MemoryView[]
  readonly layer: MemoryContextLayer
  readonly budget: number
  readonly seenContent: Set<string>
  readonly contexts?: ReadonlyMap<string, MemoryExposureContext>
}) {
  const blocks: string[] = []
  let used = 0
  let truncated = 0
  let dropped = 0
  const exposures: MemoryExposure[] = []
  let hintForMore = false
  for (const item of input.items) {
    const contentKey = normalizeMemoryText(`${item.title}\n${item.content}`)
    if (contentKey && input.seenContent.has(contentKey)) {
      dropped++
      continue
    }

    const remaining = input.budget - used
    if (remaining <= 24) {
      dropped++
      hintForMore = true
      continue
    }

    const entryLimit = Math.min(MAX_ENTRY_TOKENS, remaining)
    const rendered = renderEntry(item, input.layer, entryLimit)
    if (!rendered) {
      dropped++
      hintForMore = true
      continue
    }

    const tokens = estimateMemoryTokens(rendered.text)
    if (tokens > remaining) {
      dropped++
      hintForMore = true
      continue
    }

    input.seenContent.add(contentKey)
    blocks.push(rendered.text)
    used += tokens
    if (rendered.truncated) {
      truncated++
    }

    const context = input.contexts?.get(item.id)
    exposures.push({
      id: item.id,
      revision: item.revision,
      ...('shared' in item ? { shared: true as const } : {}),
      ...(context?.projectId ? { projectId: context.projectId } : {})
    })
  }

  return { blocks, used, truncated, dropped, exposures, hintForMore }
}

export function emptyLayerMetrics(): Record<MemoryContextLayer, MemoryLayerMetrics> {
  return {
    portrait: { count: 0, tokens: 0, truncated: 0, dropped: 0 },
    profile: { count: 0, tokens: 0, truncated: 0, dropped: 0 },
    pinned: { count: 0, tokens: 0, truncated: 0, dropped: 0 },
    relevant: { count: 0, tokens: 0, truncated: 0, dropped: 0 },
    shared: { count: 0, tokens: 0, truncated: 0, dropped: 0 }
  }
}
