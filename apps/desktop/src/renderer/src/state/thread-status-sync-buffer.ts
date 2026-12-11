import type { HandoffEvent, ThreadStatus, ThreadStatusSummary } from '@cowoo/shared'
import {
  directStatusKey,
  reduceHandoffUpdated,
  reduceHydrateSummaries,
  reduceRemoveAgent,
  reduceRemoveThread,
  reduceThreadStatusChanged,
  type ThreadStatusData
} from './thread-status-reducer'

export type ThreadStatusSyncDelta =
  | {
      readonly kind: 'status'
      readonly threadId: string
      readonly status: ThreadStatus
      readonly projectId?: string
      readonly directAgentId?: string
    }
  | { readonly kind: 'handoff'; readonly handoff: HandoffEvent }
  | { readonly kind: 'remove_thread'; readonly threadId: string }
  | { readonly kind: 'remove_project'; readonly projectId: string }
  | { readonly kind: 'remove_agent'; readonly agentId: string }

let nextStatusSyncToken = 0
const activeStatusSyncs = new Map<number, ThreadStatusSyncDelta[]>()

export function beginStatusSync(): number {
  const token = ++nextStatusSyncToken
  activeStatusSyncs.set(token, [])
  return token
}

export function cancelStatusSync(token: number): void {
  activeStatusSyncs.delete(token)
}

export function recordStatusSyncDelta(delta: ThreadStatusSyncDelta): void {
  for (const deltas of activeStatusSyncs.values()) {
    deltas.push(delta)
  }
}

export function reduceRemoveProject(state: ThreadStatusData, projectId: string): ThreadStatusData {
  const entries = state.entriesByProject[projectId]
  if (!entries) return state
  const byThreadId = { ...state.byThreadId }
  const directKeyToThreadId = { ...state.directKeyToThreadId }
  for (const entry of entries) {
    delete byThreadId[entry.threadId]
    if (entry.directAgentId) {
      delete directKeyToThreadId[directStatusKey(entry.projectId, entry.directAgentId)]
    }
  }
  const entriesByProject = { ...state.entriesByProject }
  delete entriesByProject[projectId]
  return { byThreadId, directKeyToThreadId, entriesByProject }
}

export function hydrateSummariesForSync(
  state: ThreadStatusData,
  summaries: readonly ThreadStatusSummary[],
  syncToken: number
): ThreadStatusData | null {
  const deltas = activeStatusSyncs.get(syncToken)
  activeStatusSyncs.delete(syncToken)
  if (syncToken !== nextStatusSyncToken) return null

  let next = reduceHydrateSummaries(state, summaries)
  for (const delta of deltas ?? []) {
    if (delta.kind === 'status') {
      next = reduceThreadStatusChanged(
        next,
        delta.threadId,
        delta.status,
        delta.projectId,
        delta.directAgentId
      )
    } else if (delta.kind === 'handoff') {
      next = reduceHandoffUpdated(next, delta.handoff)
    } else if (delta.kind === 'remove_thread') {
      next = reduceRemoveThread(next, delta.threadId)
    } else if (delta.kind === 'remove_project') {
      next = reduceRemoveProject(next, delta.projectId)
    } else if (delta.kind === 'remove_agent') {
      next = reduceRemoveAgent(next, delta.agentId).next
    }
  }
  return next
}
