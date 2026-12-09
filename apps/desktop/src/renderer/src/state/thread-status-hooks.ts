import { useThreadHandoffsStore } from './thread-handoffs-store'
import { useThreadInteractionsStore } from './thread-interactions-store'
import {
  BASELINE_KEY,
  parseReadCursor,
  readCursor,
  useReadThrough,
  ZERO_READ_CURSOR
} from './thread-read-state'
import {
  aggregateCollapsedProject,
  aggregateDirectGroup,
  aggregateHiddenTaskThreads,
  countUnreadCompletions,
  directStatusKey,
  EMPTY_COMPLETIONS,
  EMPTY_STATUS_ENTRIES,
  isThreadWaiting,
  resolveFourLevelMode
} from './thread-status-selectors'
import { useThreadStatusStore } from './thread-status-store'

export function useThreadUnreadCount(threadId: string | null): number {
  const completions = useThreadStatusStore((state) =>
    threadId
      ? (state.byThreadId[threadId]?.recentCompletions ?? EMPTY_COMPLETIONS)
      : EMPTY_COMPLETIONS
  )
  const rawCursor = useReadThrough((state) =>
    threadId ? (state[threadId] ?? state[BASELINE_KEY]) : undefined
  )
  if (!threadId || completions.length === 0) return 0
  return countUnreadCompletions(completions, parseReadCursor(rawCursor) ?? ZERO_READ_CURSOR)
}

export function useDirectAgentStatus(projectId: string, agentId: string) {
  const key = directStatusKey(projectId, agentId)
  const threadId = useThreadStatusStore((state) => state.directKeyToThreadId[key])
  const entry = useThreadStatusStore((state) => (threadId ? state.byThreadId[threadId] : undefined))
  const interactions = useThreadInteractionsStore((state) =>
    threadId ? state.interactionsByThread[threadId] : undefined
  )
  const handoffs = useThreadHandoffsStore((state) =>
    threadId ? state.handoffsByThread[threadId] : undefined
  )
  const rawCursor = useReadThrough((state) =>
    threadId ? (state[threadId] ?? state[BASELINE_KEY]) : undefined
  )
  const waiting = isThreadWaiting(entry, interactions, handoffs)
  const loading = !waiting && entry?.status === 'running'
  const unreadCount = entry
    ? countUnreadCompletions(
        entry.recentCompletions,
        parseReadCursor(rawCursor) ?? ZERO_READ_CURSOR
      )
    : 0
  return {
    mode: resolveFourLevelMode(waiting ? 1 : 0, loading ? 1 : 0, unreadCount),
    waiting,
    loading,
    unreadCount
  }
}

export function useDirectGroupStatus(projectId: string, agentIds: ReadonlySet<string> | null) {
  const entries = useThreadStatusStore(
    (state) => state.entriesByProject[projectId] ?? EMPTY_STATUS_ENTRIES
  )
  const interactionsByThread = useThreadInteractionsStore((state) => state.interactionsByThread)
  const handoffsByThread = useThreadHandoffsStore((state) => state.handoffsByThread)
  const readState = useReadThrough((state) => state)
  return aggregateDirectGroup(
    entries,
    agentIds,
    interactionsByThread,
    handoffsByThread,
    (threadId) => readCursor(readState, threadId)
  )
}

export function useCollapsedProjectStatus(projectId: string) {
  const entries = useThreadStatusStore(
    (state) => state.entriesByProject[projectId] ?? EMPTY_STATUS_ENTRIES
  )
  const interactionsByThread = useThreadInteractionsStore((state) => state.interactionsByThread)
  const handoffsByThread = useThreadHandoffsStore((state) => state.handoffsByThread)
  const readState = useReadThrough((state) => state)
  return aggregateCollapsedProject(entries, interactionsByThread, handoffsByThread, (threadId) =>
    readCursor(readState, threadId)
  )
}

export function useHiddenTaskThreadsStatus(
  projectId: string,
  hiddenThreadIds: ReadonlySet<string>
) {
  const entries = useThreadStatusStore(
    (state) => state.entriesByProject[projectId] ?? EMPTY_STATUS_ENTRIES
  )
  const interactionsByThread = useThreadInteractionsStore((state) => state.interactionsByThread)
  const handoffsByThread = useThreadHandoffsStore((state) => state.handoffsByThread)
  const readState = useReadThrough((state) => state)
  return aggregateHiddenTaskThreads(
    entries,
    hiddenThreadIds,
    interactionsByThread,
    handoffsByThread,
    (threadId) => readCursor(readState, threadId)
  )
}
