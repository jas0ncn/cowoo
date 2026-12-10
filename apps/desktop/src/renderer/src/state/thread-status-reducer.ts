import {
  isThreadArchived,
  type HandoffEvent,
  type Thread,
  type ThreadStatus,
  type ThreadStatusSummary
} from '@cowoo/shared'
import {
  directStatusKey,
  mergeThreadCompletions,
  rebuildEntriesByProject,
  type ThreadStatusEntry
} from './thread-status-selectors'

export * from './thread-status-selectors'

export interface ThreadStatusData {
  byThreadId: Record<string, ThreadStatusEntry>
  directKeyToThreadId: Record<string, string>
  entriesByProject: Record<string, readonly ThreadStatusEntry[]>
}

export function reduceHydrateSummaries(
  state: ThreadStatusData,
  summaries: readonly ThreadStatusSummary[]
): ThreadStatusData {
  const byThreadId: Record<string, ThreadStatusEntry> = {}
  const directKeyToThreadId: Record<string, string> = {}
  const grouped = new Map<string, ThreadStatusEntry[]>()
  for (const summary of summaries) {
    const prev = state.byThreadId[summary.threadId]
    const existing = prev ? prev.recentCompletions : []
    const entry: ThreadStatusEntry = {
      threadId: summary.threadId,
      projectId: summary.projectId,
      ...(summary.directAgentId ? { directAgentId: summary.directAgentId } : {}),
      status: summary.status,
      recentCompletions: mergeThreadCompletions(existing, summary.recentCompletions),
      pendingConfirmHandoffIds: [...new Set(summary.pendingConfirmHandoffIds)]
    }
    byThreadId[entry.threadId] = entry
    if (entry.directAgentId) {
      directKeyToThreadId[directStatusKey(entry.projectId, entry.directAgentId)] = entry.threadId
    }
    const list = grouped.get(entry.projectId) ?? []
    list.push(entry)
    grouped.set(entry.projectId, list)
  }
  const entriesByProject: Record<string, readonly ThreadStatusEntry[]> = {}
  for (const [projectId, list] of grouped) entriesByProject[projectId] = list
  return { byThreadId, directKeyToThreadId, entriesByProject }
}

export function reduceRegisterThreads(
  state: ThreadStatusData,
  threads: readonly Thread[]
): ThreadStatusData {
  let byThreadId = state.byThreadId
  let directKeyToThreadId = state.directKeyToThreadId
  const affected = new Set<string>()
  const ensureMutable = () => {
    if (byThreadId !== state.byThreadId) return
    byThreadId = { ...state.byThreadId }
    directKeyToThreadId = { ...state.directKeyToThreadId }
  }
  const clearOldDirectKey = (prev: ThreadStatusEntry) => {
    if (!prev.directAgentId) return
    const oldKey = directStatusKey(prev.projectId, prev.directAgentId)
    if (directKeyToThreadId[oldKey] === prev.threadId) delete directKeyToThreadId[oldKey]
  }
  for (const thread of threads) {
    const prev = byThreadId[thread.id]
    if (isThreadArchived(thread)) {
      if (!prev) continue
      ensureMutable()
      delete byThreadId[thread.id]
      clearOldDirectKey(prev)
      affected.add(prev.projectId)
      continue
    }
    if (
      prev &&
      prev.projectId === thread.projectId &&
      prev.directAgentId === thread.directAgentId &&
      prev.status === thread.status
    ) {
      continue
    }
    ensureMutable()
    if (prev && prev.directAgentId !== thread.directAgentId) clearOldDirectKey(prev)
    byThreadId[thread.id] = {
      threadId: thread.id,
      projectId: thread.projectId,
      ...(thread.directAgentId ? { directAgentId: thread.directAgentId } : {}),
      status: thread.status,
      recentCompletions: prev ? prev.recentCompletions : [],
      pendingConfirmHandoffIds: prev ? prev.pendingConfirmHandoffIds : []
    }
    if (thread.directAgentId) {
      directKeyToThreadId[directStatusKey(thread.projectId, thread.directAgentId)] = thread.id
    }
    affected.add(thread.projectId)
  }
  if (affected.size === 0) return state
  return {
    byThreadId,
    directKeyToThreadId,
    entriesByProject: rebuildEntriesByProject(byThreadId, state.entriesByProject, affected)
  }
}

export function reduceThreadStatusChanged(
  state: ThreadStatusData,
  threadId: string,
  status: ThreadStatus,
  projectId?: string,
  directAgentId?: string
): ThreadStatusData {
  const prev = state.byThreadId[threadId]
  const targetProjectId = projectId ?? prev?.projectId
  if (!targetProjectId) return state
  const targetDirectAgentId = directAgentId ?? prev?.directAgentId
  if (
    prev &&
    prev.status === status &&
    prev.projectId === targetProjectId &&
    prev.directAgentId === targetDirectAgentId
  ) {
    return state
  }
  const byThreadId = {
    ...state.byThreadId,
    [threadId]: {
      threadId,
      projectId: targetProjectId,
      ...(targetDirectAgentId ? { directAgentId: targetDirectAgentId } : {}),
      status,
      recentCompletions: prev ? prev.recentCompletions : [],
      pendingConfirmHandoffIds: prev ? prev.pendingConfirmHandoffIds : []
    }
  }
  const directKeyToThreadId = targetDirectAgentId
    ? {
        ...state.directKeyToThreadId,
        [directStatusKey(targetProjectId, targetDirectAgentId)]: threadId
      }
    : state.directKeyToThreadId
  return {
    byThreadId,
    directKeyToThreadId,
    entriesByProject: rebuildEntriesByProject(byThreadId, state.entriesByProject, [targetProjectId])
  }
}

export function reduceHandoffUpdated(
  state: ThreadStatusData,
  handoff: HandoffEvent
): ThreadStatusData {
  const prev = state.byThreadId[handoff.threadId]
  if (!prev) return state
  const exists = prev.pendingConfirmHandoffIds.includes(handoff.id)
  let nextIds: readonly string[]
  if (handoff.status === 'pending_confirm') {
    if (exists) return state
    nextIds = [...prev.pendingConfirmHandoffIds, handoff.id]
  } else {
    if (!exists) return state
    nextIds = prev.pendingConfirmHandoffIds.filter((id) => id !== handoff.id)
  }
  const byThreadId = {
    ...state.byThreadId,
    [handoff.threadId]: { ...prev, pendingConfirmHandoffIds: nextIds }
  }
  return {
    byThreadId,
    directKeyToThreadId: state.directKeyToThreadId,
    entriesByProject: rebuildEntriesByProject(byThreadId, state.entriesByProject, [prev.projectId])
  }
}

export function reduceRemoveThread(state: ThreadStatusData, threadId: string): ThreadStatusData {
  const prev = state.byThreadId[threadId]
  if (!prev) return state
  const byThreadId = { ...state.byThreadId }
  delete byThreadId[threadId]
  const directKeyToThreadId = { ...state.directKeyToThreadId }
  if (prev.directAgentId) {
    const key = directStatusKey(prev.projectId, prev.directAgentId)
    if (directKeyToThreadId[key] === threadId) delete directKeyToThreadId[key]
  }
  return {
    byThreadId,
    directKeyToThreadId,
    entriesByProject: rebuildEntriesByProject(byThreadId, state.entriesByProject, [prev.projectId])
  }
}

export function reduceRemoveAgent(
  state: ThreadStatusData,
  agentId: string
): { readonly next: ThreadStatusData; readonly removedThreadIds: string[] } {
  const affected = new Set<string>()
  const removedThreadIds: string[] = []
  let byThreadId = state.byThreadId
  let directKeyToThreadId = state.directKeyToThreadId
  for (const entry of Object.values(state.byThreadId)) {
    if (entry.directAgentId !== agentId) continue
    if (byThreadId === state.byThreadId) {
      byThreadId = { ...state.byThreadId }
      directKeyToThreadId = { ...state.directKeyToThreadId }
    }
    delete byThreadId[entry.threadId]
    delete directKeyToThreadId[directStatusKey(entry.projectId, agentId)]
    affected.add(entry.projectId)
    removedThreadIds.push(entry.threadId)
  }
  if (affected.size === 0) return { next: state, removedThreadIds }
  return {
    next: {
      byThreadId,
      directKeyToThreadId,
      entriesByProject: rebuildEntriesByProject(byThreadId, state.entriesByProject, affected)
    },
    removedThreadIds
  }
}
