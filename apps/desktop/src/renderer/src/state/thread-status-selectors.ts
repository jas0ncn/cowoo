import {
  THREAD_COMPLETION_CAP,
  type HandoffEvent,
  type PendingInteraction,
  type ThreadCompletion,
  type ThreadStatus
} from '@cowoo/shared'
import { isCompletionUnread, type ReadCursor } from './thread-read-cursor'

export interface ThreadStatusEntry {
  readonly threadId: string
  readonly projectId: string
  readonly directAgentId?: string
  readonly status: ThreadStatus
  readonly recentCompletions: readonly ThreadCompletion[]
  readonly pendingConfirmHandoffIds: readonly string[]
}

export type FourLevelStatusMode = 'waiting' | 'loading' | 'unread' | 'idle'

export const EMPTY_STATUS_ENTRIES: readonly ThreadStatusEntry[] = []
export const EMPTY_COMPLETIONS: readonly ThreadCompletion[] = []

export function directStatusKey(projectId: string, agentId: string): string {
  return `${projectId}:${agentId}`
}

export function resolveFourLevelMode(
  waitingCount: number,
  loadingCount: number,
  unreadCount: number
): FourLevelStatusMode {
  if (waitingCount >= 1) return 'waiting'
  if (loadingCount >= 1) return 'loading'
  if (unreadCount >= 1) return 'unread'
  return 'idle'
}

export function formatUnreadCount(count: number): string {
  return count > 99 ? '99+' : String(count)
}

function compareCompletionDesc(a: ThreadCompletion, b: ThreadCompletion): number {
  if (b.completedAt !== a.completedAt) return b.completedAt - a.completedAt
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
}

export function mergeThreadCompletions(
  existing: readonly ThreadCompletion[],
  incoming: readonly ThreadCompletion[]
): readonly ThreadCompletion[] {
  const byId = new Map<string, number>()
  for (const item of existing) byId.set(item.id, item.completedAt)
  for (const item of incoming) {
    const prev = byId.get(item.id)
    if (prev === undefined || item.completedAt > prev) byId.set(item.id, item.completedAt)
  }
  const merged = [...byId.entries()]
    .map(([id, completedAt]) => ({ id, completedAt }))
    .toSorted(compareCompletionDesc)
    .slice(0, THREAD_COMPLETION_CAP)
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
  byThreadId: Record<string, ThreadStatusEntry>,
  prev: Record<string, readonly ThreadStatusEntry[]>,
  affectedProjects: Iterable<string>
): Record<string, readonly ThreadStatusEntry[]> {
  const next = { ...prev }
  for (const projectId of affectedProjects) {
    const list = Object.values(byThreadId).filter((entry) => entry.projectId === projectId)
    if (list.length > 0) next[projectId] = list
    else delete next[projectId]
  }
  return next
}

export function countUnreadCompletions(
  completions: readonly ThreadCompletion[],
  cursor: ReadCursor
): number {
  let count = 0
  for (const item of completions) {
    if (isCompletionUnread(item, cursor)) count += 1
  }
  return count
}

export function isThreadWaiting(
  entry: ThreadStatusEntry | undefined,
  interactions: readonly PendingInteraction[] | undefined,
  handoffs: readonly HandoffEvent[] | undefined,
  fallbackStatus?: ThreadStatus
): boolean {
  if (interactions && interactions.length > 0) return true
  if (entry && entry.pendingConfirmHandoffIds.length > 0) return true
  if (handoffs?.some((item) => item.status === 'pending_confirm')) return true
  return (entry?.status ?? fallbackStatus) === 'paused_guard'
}

export interface DirectGroupSummary {
  readonly mode: FourLevelStatusMode
  readonly waitingCount: number
  readonly loadingCount: number
  readonly unreadCount: number
}

export function aggregateDirectGroup(
  entries: readonly ThreadStatusEntry[],
  agentIds: ReadonlySet<string> | null,
  interactionsByThread: Record<string, readonly PendingInteraction[]>,
  handoffsByThread: Record<string, readonly HandoffEvent[]>,
  readCursorFor: (threadId: string) => ReadCursor
): DirectGroupSummary {
  let waitingCount = 0
  let loadingCount = 0
  let unreadCount = 0
  for (const entry of entries) {
    if (!entry.directAgentId) continue
    if (agentIds && !agentIds.has(entry.directAgentId)) continue
    const waiting = isThreadWaiting(
      entry,
      interactionsByThread[entry.threadId],
      handoffsByThread[entry.threadId]
    )
    if (waiting) waitingCount += 1
    else if (entry.status === 'running') loadingCount += 1
    unreadCount += countUnreadCompletions(entry.recentCompletions, readCursorFor(entry.threadId))
  }
  return {
    mode: resolveFourLevelMode(waitingCount, loadingCount, unreadCount),
    waitingCount,
    loadingCount,
    unreadCount
  }
}

export interface HiddenTaskThreadsSummary {
  readonly waitingCount: number
  readonly unreadCount: number
}

export function aggregateHiddenTaskThreads(
  entries: readonly ThreadStatusEntry[],
  hiddenThreadIds: ReadonlySet<string>,
  interactionsByThread: Record<string, readonly PendingInteraction[]>,
  handoffsByThread: Record<string, readonly HandoffEvent[]>,
  readCursorFor: (threadId: string) => ReadCursor
): HiddenTaskThreadsSummary {
  if (hiddenThreadIds.size === 0) return { waitingCount: 0, unreadCount: 0 }
  const entryById = new Map<string, ThreadStatusEntry>()
  for (const entry of entries) {
    if (!entry.directAgentId) entryById.set(entry.threadId, entry)
  }
  let waitingCount = 0
  let unreadCount = 0
  for (const threadId of hiddenThreadIds) {
    const entry = entryById.get(threadId)
    if (isThreadWaiting(entry, interactionsByThread[threadId], handoffsByThread[threadId])) {
      waitingCount += 1
    }
    if (entry) {
      unreadCount += countUnreadCompletions(entry.recentCompletions, readCursorFor(threadId))
    }
  }
  return { waitingCount, unreadCount }
}

export interface CollapsedProjectSummary {
  readonly mode: FourLevelStatusMode
  readonly waitingCount: number
  readonly loadingCount: number
  readonly taskUnreadCount: number
  readonly dmUnreadCount: number
  readonly totalUnreadCount: number
}

export function aggregateCollapsedProject(
  entries: readonly ThreadStatusEntry[],
  interactionsByThread: Record<string, readonly PendingInteraction[]>,
  handoffsByThread: Record<string, readonly HandoffEvent[]>,
  readCursorFor: (threadId: string) => ReadCursor
): CollapsedProjectSummary {
  let waitingCount = 0
  let loadingCount = 0
  let taskUnreadCount = 0
  let dmUnreadCount = 0
  for (const entry of entries) {
    const waiting = isThreadWaiting(
      entry,
      interactionsByThread[entry.threadId],
      handoffsByThread[entry.threadId]
    )
    if (waiting) waitingCount += 1
    else if (entry.status === 'running') loadingCount += 1
    const unread = countUnreadCompletions(entry.recentCompletions, readCursorFor(entry.threadId))
    if (entry.directAgentId) dmUnreadCount += unread
    else taskUnreadCount += unread
  }
  const totalUnreadCount = taskUnreadCount + dmUnreadCount
  return {
    mode: resolveFourLevelMode(waitingCount, loadingCount, totalUnreadCount),
    waitingCount,
    loadingCount,
    taskUnreadCount,
    dmUnreadCount,
    totalUnreadCount
  }
}
