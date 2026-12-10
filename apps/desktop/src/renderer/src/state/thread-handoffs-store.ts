import type { DaemonRuntimeInfo, HandoffEvent } from '@cowoo/shared'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { daemonFetch } from '../lib/daemon-client'

export const EMPTY_HANDOFFS: readonly HandoffEvent[] = []

export function usePendingHandoffSources(threadId: string | null): readonly string[] {
  return useThreadHandoffsStore(
    useShallow((state) =>
      ((threadId && state.handoffsByThread[threadId]) || EMPTY_HANDOFFS)
        .filter((item) => item.status === 'pending_confirm')
        .map((item) => item.sourceMessageId)
    )
  )
}

function upsertHandoff(list: readonly HandoffEvent[], incoming: HandoffEvent): HandoffEvent[] {
  const index = list.findIndex((item) => item.id === incoming.id)
  if (index === -1) {
    return [...list, incoming]
  }
  return list.map((item, idx) => (idx === index ? incoming : item))
}

interface PendingHandoffLoad {
  readonly seq: number
  readonly updatedIds: Set<string>
}

const latestLoadSeq = new Map<string, number>()
const activeLoads = new Map<string, Set<PendingHandoffLoad>>()

function beginHandoffLoad(threadId: string): PendingHandoffLoad {
  const seq = (latestLoadSeq.get(threadId) ?? 0) + 1
  latestLoadSeq.set(threadId, seq)
  const tracker: PendingHandoffLoad = { seq, updatedIds: new Set() }
  let set = activeLoads.get(threadId)
  if (!set) {
    set = new Set()
    activeLoads.set(threadId, set)
  }
  set.add(tracker)
  return tracker
}

function finishHandoffLoad(threadId: string, tracker: PendingHandoffLoad): boolean {
  const set = activeLoads.get(threadId)
  if (set) {
    set.delete(tracker)
    if (set.size === 0) activeLoads.delete(threadId)
  }
  return latestLoadSeq.get(threadId) === tracker.seq
}

function recordHandoffMutation(threadId: string, handoffId: string): void {
  const set = activeLoads.get(threadId)
  if (!set) return
  for (const tracker of set) tracker.updatedIds.add(handoffId)
}

function mergeHandoffs(
  localList: readonly HandoffEvent[] | undefined,
  remoteList: readonly HandoffEvent[],
  updatedIds: ReadonlySet<string>
): HandoffEvent[] {
  if (updatedIds.size === 0 || !localList) return [...remoteList]
  const localById = new Map(localList.map((item) => [item.id, item]))
  const seen = new Set<string>()
  const merged = remoteList.map((remote) => {
    seen.add(remote.id)
    if (updatedIds.has(remote.id)) return localById.get(remote.id) ?? remote
    return remote
  })
  for (const local of localList) {
    if (!seen.has(local.id) && updatedIds.has(local.id)) merged.push(local)
  }
  return merged
}

interface ThreadHandoffsState {
  handoffsByThread: Record<string, HandoffEvent[]>
  guardReasonByHandoff: Record<string, string>
  busyHandoffId: string | null

  loadHandoffs(daemon: DaemonRuntimeInfo, threadId: string): Promise<void>
  approveHandoff(daemon: DaemonRuntimeInfo, handoffId: string): Promise<void>
  cancelHandoff(daemon: DaemonRuntimeInfo, handoffId: string): Promise<void>
  applyHandoffUpdated(handoff: HandoffEvent, guardReason?: string): void
  clearThread(threadId: string): void
  clearThreads(threadIds: readonly string[]): void
}

export const useThreadHandoffsStore = create<ThreadHandoffsState>((set) => ({
  handoffsByThread: {},
  guardReasonByHandoff: {},
  busyHandoffId: null,

  async loadHandoffs(daemon, threadId) {
    const tracker = beginHandoffLoad(threadId)
    try {
      const res = await daemonFetch<{ handoffs: HandoffEvent[] }>(
        daemon,
        `/api/threads/${threadId}/handoffs`
      )
      if (!finishHandoffLoad(threadId, tracker)) return
      set((state) => ({
        handoffsByThread: {
          ...state.handoffsByThread,
          [threadId]: mergeHandoffs(
            state.handoffsByThread[threadId],
            res.handoffs,
            tracker.updatedIds
          )
        }
      }))
    } catch (error) {
      finishHandoffLoad(threadId, tracker)
      throw error
    }
  },

  async approveHandoff(daemon, handoffId) {
    set({ busyHandoffId: handoffId })
    try {
      const res = await daemonFetch<{ handoff: HandoffEvent }>(
        daemon,
        `/api/handoffs/${handoffId}/approve`,
        { method: 'POST' }
      )
      recordHandoffMutation(res.handoff.threadId, res.handoff.id)
      set((state) => {
        const list = state.handoffsByThread[res.handoff.threadId] ?? []
        return {
          busyHandoffId: null,
          handoffsByThread: {
            ...state.handoffsByThread,
            [res.handoff.threadId]: upsertHandoff(list, res.handoff)
          }
        }
      })
    } catch {
      set({ busyHandoffId: null })
    }
  },

  async cancelHandoff(daemon, handoffId) {
    set({ busyHandoffId: handoffId })
    try {
      const res = await daemonFetch<{ handoff: HandoffEvent }>(
        daemon,
        `/api/handoffs/${handoffId}/cancel`,
        { method: 'POST' }
      )
      recordHandoffMutation(res.handoff.threadId, res.handoff.id)
      set((state) => {
        const list = state.handoffsByThread[res.handoff.threadId] ?? []
        return {
          busyHandoffId: null,
          handoffsByThread: {
            ...state.handoffsByThread,
            [res.handoff.threadId]: upsertHandoff(list, res.handoff)
          }
        }
      })
    } catch {
      set({ busyHandoffId: null })
    }
  },

  applyHandoffUpdated(handoff, guardReason) {
    recordHandoffMutation(handoff.threadId, handoff.id)
    set((state) => {
      const list = state.handoffsByThread[handoff.threadId] ?? []
      const nextReasons = { ...state.guardReasonByHandoff }
      if (guardReason) {
        nextReasons[handoff.id] = guardReason
      } else if (handoff.status !== 'pending_confirm') {
        delete nextReasons[handoff.id]
      }
      return {
        handoffsByThread: {
          ...state.handoffsByThread,
          [handoff.threadId]: upsertHandoff(list, handoff)
        },
        guardReasonByHandoff: nextReasons
      }
    })
  },

  clearThread(threadId) {
    set((state) => {
      const removed = state.handoffsByThread[threadId]
      if (!removed) return state
      const handoffsByThread = { ...state.handoffsByThread }
      delete handoffsByThread[threadId]
      const guardReasonByHandoff = { ...state.guardReasonByHandoff }
      for (const item of removed) delete guardReasonByHandoff[item.id]
      return { handoffsByThread, guardReasonByHandoff }
    })
  },

  clearThreads(threadIds) {
    if (threadIds.length === 0) return
    set((state) => {
      let handoffsByThread = state.handoffsByThread
      let guardReasonByHandoff = state.guardReasonByHandoff
      for (const threadId of threadIds) {
        const removed = handoffsByThread[threadId]
        if (!removed) continue
        if (handoffsByThread === state.handoffsByThread) {
          handoffsByThread = { ...state.handoffsByThread }
          guardReasonByHandoff = { ...state.guardReasonByHandoff }
        }
        delete handoffsByThread[threadId]
        for (const item of removed) delete guardReasonByHandoff[item.id]
      }
      return handoffsByThread === state.handoffsByThread
        ? state
        : { handoffsByThread, guardReasonByHandoff }
    })
  }
}))
