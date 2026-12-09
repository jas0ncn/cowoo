import {
  DIRECT_THREAD_COMPLETION_CAP,
  type DirectThreadCompletion,
  type DirectThreadSummary,
  type Thread,
  type ThreadStatus
} from '@cowoo/shared'

export interface DirectThreadEntry {
  readonly threadId: string
  readonly projectId: string
  readonly agentId: string
  readonly status: ThreadStatus
  readonly recentCompletions: readonly DirectThreadCompletion[]
}

export interface DirectThreadStatusData {
  byKey: Record<string, DirectThreadEntry>
  keyByThreadId: Record<string, string>
  entriesByProject: Record<string, readonly DirectThreadEntry[]>
}

export type DirectBubbleMode = 'loading' | 'unread' | 'idle'

export const EMPTY_DIRECT_ENTRIES: readonly DirectThreadEntry[] = []

export function directStatusKey(projectId: string, agentId: string): string {
  return `${projectId}:${agentId}`
}

export function resolveDirectBubbleMode(loading: boolean, unreadCount: number): DirectBubbleMode {
  if (loading) return 'loading'
  if (unreadCount >= 1) return 'unread'
  return 'idle'
}

export function formatUnreadCount(count: number): string {
  return count > 99 ? '99+' : String(count)
}

export function countUnreadCompletions(
  completions: readonly DirectThreadCompletion[],
  watermark: number
): number {
  let count = 0
  for (const item of completions) {
    if (item.completedAt > watermark) count += 1
  }
  return count
}

export function countGroupLoading(
  entries: readonly DirectThreadEntry[],
  agentIds: ReadonlySet<string> | null
): number {
  let count = 0
  for (const entry of entries) {
    if (agentIds && !agentIds.has(entry.agentId)) continue
    if (entry.status === 'running') count += 1
  }
  return count
}

export function countGroupUnread(
  entries: readonly DirectThreadEntry[],
  agentIds: ReadonlySet<string> | null,
  readWatermarkFor: (threadId: string) => number
): number {
  let total = 0
  for (const entry of entries) {
    if (agentIds && !agentIds.has(entry.agentId)) continue
    total += countUnreadCompletions(entry.recentCompletions, readWatermarkFor(entry.threadId))
  }
  return total
}

export function mergeDirectCompletions(
  existing: readonly DirectThreadCompletion[],
  incoming: readonly DirectThreadCompletion[]
): readonly DirectThreadCompletion[] {
  const byId = new Map<string, number>()
  for (const item of existing) byId.set(item.id, item.completedAt)
  for (const item of incoming) {
    const prev = byId.get(item.id)
    if (prev === undefined || item.completedAt > prev) byId.set(item.id, item.completedAt)
  }
  const merged = [...byId.entries()]
    .map(([id, completedAt]) => ({ id, completedAt }))
    .toSorted((a, b) => b.completedAt - a.completedAt || b.id.localeCompare(a.id))
    .slice(0, DIRECT_THREAD_COMPLETION_CAP)
  if (
    merged.length === existing.length &&
    merged.every(
      (item, i) => item.id === existing[i]!.id && item.completedAt === existing[i]!.completedAt
    )
  ) {
    return existing
  }
  return merged
}

export function rebuildEntriesByProject(
  byKey: Record<string, DirectThreadEntry>,
  prev: Record<string, readonly DirectThreadEntry[]>,
  affectedProjects: Iterable<string>
): Record<string, readonly DirectThreadEntry[]> {
  const next = { ...prev }
  for (const projectId of affectedProjects) {
    const list = Object.values(byKey).filter((entry) => entry.projectId === projectId)
    if (list.length > 0) next[projectId] = list
    else delete next[projectId]
  }
  return next
}

export function reduceHydrateSummaries(
  state: DirectThreadStatusData,
  summaries: readonly DirectThreadSummary[]
): DirectThreadStatusData {
  const byKey: Record<string, DirectThreadEntry> = {}
  const keyByThreadId: Record<string, string> = {}
  const grouped = new Map<string, DirectThreadEntry[]>()
  for (const summary of summaries) {
    const key = directStatusKey(summary.projectId, summary.agentId)
    const prev = state.byKey[key]
    const existing = prev?.threadId === summary.threadId ? prev.recentCompletions : []
    const entry: DirectThreadEntry = {
      threadId: summary.threadId,
      projectId: summary.projectId,
      agentId: summary.agentId,
      status: summary.status,
      recentCompletions: mergeDirectCompletions(existing, summary.recentCompletions)
    }
    byKey[key] = entry
    keyByThreadId[summary.threadId] = key
    const list = grouped.get(summary.projectId) ?? []
    list.push(entry)
    grouped.set(summary.projectId, list)
  }
  const entriesByProject: Record<string, readonly DirectThreadEntry[]> = {}
  for (const [projectId, list] of grouped) entriesByProject[projectId] = list
  return { byKey, keyByThreadId, entriesByProject }
}

export function reduceRegisterDirectThreads(
  state: DirectThreadStatusData,
  threads: readonly Thread[]
): DirectThreadStatusData {
  let byKey = state.byKey
  let keyByThreadId = state.keyByThreadId
  const affected = new Set<string>()
  for (const thread of threads) {
    if (!thread.directAgentId) continue
    const key = directStatusKey(thread.projectId, thread.directAgentId)
    const prev = byKey[key]
    if (prev && prev.threadId === thread.id && prev.status === thread.status) continue
    if (byKey === state.byKey) {
      byKey = { ...state.byKey }
      keyByThreadId = { ...state.keyByThreadId }
    }
    if (prev && prev.threadId !== thread.id) delete keyByThreadId[prev.threadId]
    byKey[key] = {
      threadId: thread.id,
      projectId: thread.projectId,
      agentId: thread.directAgentId,
      status: thread.status,
      recentCompletions: prev?.threadId === thread.id ? prev.recentCompletions : []
    }
    keyByThreadId[thread.id] = key
    affected.add(thread.projectId)
  }
  if (affected.size === 0) return state
  return {
    byKey,
    keyByThreadId,
    entriesByProject: rebuildEntriesByProject(byKey, state.entriesByProject, affected)
  }
}

export function reduceRemoveAgent(
  state: DirectThreadStatusData,
  agentId: string
): DirectThreadStatusData {
  const affected = new Set<string>()
  let byKey = state.byKey
  let keyByThreadId = state.keyByThreadId
  for (const [key, entry] of Object.entries(state.byKey)) {
    if (entry.agentId !== agentId) continue
    if (byKey === state.byKey) {
      byKey = { ...state.byKey }
      keyByThreadId = { ...state.keyByThreadId }
    }
    delete byKey[key]
    delete keyByThreadId[entry.threadId]
    affected.add(entry.projectId)
  }
  if (affected.size === 0) return state
  return {
    byKey,
    keyByThreadId,
    entriesByProject: rebuildEntriesByProject(byKey, state.entriesByProject, affected)
  }
}
