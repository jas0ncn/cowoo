import type {
  Agent,
  DaemonRuntimeInfo,
  ReorderProjectAgentsInput,
  ReorderProjectAgentsResponse
} from '@cowoo/shared'
import type { StateCreator } from 'zustand'
import { daemonFetch } from '@/lib/daemon-client'
import type { WorkspaceState } from './workspace-state'

export const REORDER_REQUEST_TIMEOUT_MS = 8_000

interface Waiter {
  resolve: () => void
  reject: (error: Error) => void
}

interface InFlightOrderEntry {
  baselineIds: string[]
  pendingIds: string[] | null
  waiters: Waiter[]
}

export interface ProjectAgentOrderActions {
  reorderProjectAgents(projectId: string, activeAgentIds: readonly string[]): Promise<void>
  applyProjectAgentOrder(projectId: string, agentIds: readonly string[]): void
}

export interface ProjectAgentOrderActionOptions {
  readonly persist?: (
    daemon: DaemonRuntimeInfo,
    projectId: string,
    input: ReorderProjectAgentsInput,
    signal: AbortSignal
  ) => Promise<ReorderProjectAgentsResponse>
  readonly timeoutMs?: number
}

export function areAgentIdListsEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index])
}

export function applyActiveAgentOrder(
  agents: readonly Agent[],
  activeAgentIds: readonly string[]
): Agent[] {
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const ordered: Agent[] = []
  const seen = new Set<string>()

  for (const id of activeAgentIds) {
    const agent = byId.get(id)
    if (agent && agent.archivedAt == null && !seen.has(id)) {
      seen.add(id)
      ordered.push(agent)
    }
  }
  for (const agent of agents) {
    if (agent.archivedAt == null && !seen.has(agent.id)) {
      seen.add(agent.id)
      ordered.push(agent)
    }
  }
  for (const agent of agents) {
    if (agent.archivedAt != null && !seen.has(agent.id)) {
      seen.add(agent.id)
      ordered.push(agent)
    }
  }

  if (
    ordered.length === agents.length &&
    ordered.every((agent, index) => agent === agents[index])
  ) {
    return agents as Agent[]
  }
  return ordered
}

function defaultPersistOrder(
  daemon: DaemonRuntimeInfo,
  projectId: string,
  input: ReorderProjectAgentsInput,
  signal: AbortSignal
): Promise<ReorderProjectAgentsResponse> {
  return daemonFetch<ReorderProjectAgentsResponse>(
    daemon,
    `/api/projects/${projectId}/agents/order`,
    {
      method: 'PUT',
      body: JSON.stringify(input),
      signal
    }
  )
}

type WorkspaceSet = Parameters<StateCreator<WorkspaceState>>[0]
type WorkspaceGet = Parameters<StateCreator<WorkspaceState>>[1]

export function createProjectAgentOrderActions(
  set: WorkspaceSet,
  get: WorkspaceGet,
  options?: ProjectAgentOrderActionOptions
): ProjectAgentOrderActions {
  const persist = options?.persist ?? defaultPersistOrder
  const timeoutMs = options?.timeoutMs ?? REORDER_REQUEST_TIMEOUT_MS
  const inFlightByProject = new Map<string, InFlightOrderEntry>()

  async function flush(
    projectId: string,
    daemon: DaemonRuntimeInfo,
    initialIds: string[],
    entry: InFlightOrderEntry
  ): Promise<void> {
    let idsToSave = initialIds
    try {
      let lastResponse: ReorderProjectAgentsResponse | null = null
      while (true) {
        const activeDaemon = get().daemon ?? daemon
        lastResponse = await persist(
          activeDaemon,
          projectId,
          { agentIds: idsToSave },
          AbortSignal.timeout(timeoutMs)
        )
        if (entry.pendingIds === null) break
        idsToSave = entry.pendingIds
        entry.pendingIds = null
      }
      inFlightByProject.delete(projectId)
      if (lastResponse) {
        const serverAgents = lastResponse.agents
        set((state) => ({
          agentsByProject: { ...state.agentsByProject, [projectId]: serverAgents }
        }))
      }
      for (const waiter of entry.waiters) waiter.resolve()
    } catch (error) {
      inFlightByProject.delete(projectId)
      set((state) => {
        const latest = state.agentsByProject[projectId]
        if (!latest) return state
        const reverted = applyActiveAgentOrder(latest, entry.baselineIds)
        if (reverted === latest) return state
        return { agentsByProject: { ...state.agentsByProject, [projectId]: reverted } }
      })
      const err = error instanceof Error ? error : new Error(String(error))
      for (const waiter of entry.waiters) waiter.reject(err)
    }
  }

  return {
    reorderProjectAgents(projectId, activeAgentIds) {
      const daemon = get().daemon
      if (!daemon) return Promise.reject(new Error('Daemon unavailable'))

      const currentAgents = get().agentsByProject[projectId] ?? []
      const currentActiveIds = currentAgents
        .filter((agent) => agent.archivedAt == null)
        .map((agent) => agent.id)
      const nextAgents = applyActiveAgentOrder(currentAgents, activeAgentIds)
      const normalizedNextIds = nextAgents
        .filter((agent) => agent.archivedAt == null)
        .map((agent) => agent.id)

      const existingEntry = inFlightByProject.get(projectId)
      if (areAgentIdListsEqual(currentActiveIds, normalizedNextIds)) {
        if (!existingEntry) return Promise.resolve()
        return new Promise<void>((resolve, reject) => {
          existingEntry.waiters.push({ resolve, reject })
        })
      }

      set((state) => {
        const current = state.agentsByProject[projectId]
        if (!current) return state
        const updated = applyActiveAgentOrder(current, normalizedNextIds)
        if (updated === current) return state
        return { agentsByProject: { ...state.agentsByProject, [projectId]: updated } }
      })

      if (existingEntry) {
        existingEntry.pendingIds = [...normalizedNextIds]
        return new Promise<void>((resolve, reject) => {
          existingEntry.waiters.push({ resolve, reject })
        })
      }

      const entry: InFlightOrderEntry = {
        baselineIds: currentActiveIds,
        pendingIds: null,
        waiters: []
      }
      inFlightByProject.set(projectId, entry)
      return new Promise<void>((resolve, reject) => {
        entry.waiters.push({ resolve, reject })
        void flush(projectId, daemon, [...normalizedNextIds], entry)
      })
    },

    applyProjectAgentOrder(projectId, agentIds) {
      if (inFlightByProject.has(projectId)) return
      const existing = get().agentsByProject[projectId]
      if (!existing) return
      const knownIds = new Set(existing.map((agent) => agent.id))
      if (agentIds.some((id) => !knownIds.has(id))) {
        void get().loadProjectChildren(projectId)
        return
      }
      set((state) => {
        const current = state.agentsByProject[projectId]
        if (!current) return state
        const updated = applyActiveAgentOrder(current, agentIds)
        if (updated === current) return state
        return { agentsByProject: { ...state.agentsByProject, [projectId]: updated } }
      })
    }
  }
}
