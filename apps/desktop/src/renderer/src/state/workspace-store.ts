import { writeDiagnosticLog, usageRepositoryCount } from '@cowoo/shared'
import type {
  Agent,
  CreateProjectResult,
  Project,
  SetAgentArchivedInput,
  Thread
} from '@cowoo/shared'
import type { WorkspaceState } from './workspace-state'
import { create } from 'zustand'
import { createProjectAgentOrderActions } from './project-agent-order'
import { createThreadActions } from './workspace-thread-actions'
import { createTaskThreadDraftActions, restoreTaskThreadDrafts } from './workspace-thread-drafts'
import { daemonFetch, DaemonRequestError } from '@/lib/daemon-client'
import { useEngineSettingsStore } from './engine-settings-store'
import { useEngineQuotaStore } from './engine-quota-store'
import { useThreadStatusStore } from './thread-status-store'
import { useExternalSessionsStore } from './external-sessions-store'
import { useUiShellStore } from './ui-shell-store'
import { seedThreadActivity } from './thread-activity-store'
import {
  moveProject,
  persistWorkspaceNavigation,
  restoreWorkspaceState
} from './workspace-navigation'
import { patchThreadStatusInRecord, upsertById } from './workspace-store-helpers'

export const EMPTY_AGENTS: readonly Agent[] = []
export const EMPTY_THREADS: readonly Thread[] = []

export const useWorkspaceStore = create<WorkspaceState>((set, get, api) => ({
  ...createThreadActions(set, get, api),
  ...createTaskThreadDraftActions(set, get, api),
  ...createProjectAgentOrderActions(set, get),
  bootstrapped: false,
  daemon: null,
  connectionError: null,
  projects: [],
  expandedProjectIds: new Set<string>(),
  expandedThreadListProjectIds: new Set<string>(),
  expandedArchivedProjectIds: new Set<string>(),
  activeProjectId: null,
  agentsByProject: {},
  threadsByProject: {},
  pendingDirectAgentId: null,
  activeThreadId: null,
  taskThreadDrafts: restoreTaskThreadDrafts(),

  async bootstrap() {
    try {
      const bridge = window.cowooDesktop
      if (!bridge) {
        set({ bootstrapped: true, connectionError: 'Electron preload bridge is unavailable.' })
        return
      }
      const daemon = await bridge.getDaemonConnection()
      set({ daemon, connectionError: null })
      const [, , , projectsRes] = await Promise.all([
        useEngineSettingsStore.getState().loadFromDaemon(daemon),
        useEngineQuotaStore.getState().loadFromDaemon(daemon),
        useThreadStatusStore.getState().syncFromDaemon(daemon),
        daemonFetch<{ projects: Project[] }>(daemon, '/api/projects')
      ])
      await restoreWorkspaceState(projectsRes.projects, set, get)
      set({ bootstrapped: true })
    } catch (error) {
      writeDiagnosticLog(console.warn, 'renderer', 'workspace_bootstrap_failed', {
        status: error instanceof DaemonRequestError ? error.status : undefined
      })
      set({
        bootstrapped: true,
        connectionError: error instanceof Error ? error.message : String(error)
      })
    }
  },

  async loadProjectChildren(projectId) {
    const daemon = get().daemon
    if (!daemon) return
    const [agentsRes, { threads: allThreads }] = await Promise.all([
      daemonFetch<{ agents: Agent[] }>(daemon, `/api/projects/${projectId}/agents`),
      daemonFetch<{ threads: Thread[] }>(daemon, `/api/projects/${projectId}/threads`)
    ])
    const draftId = get().taskThreadDrafts[projectId]?.thread?.id
    const threads = allThreads.filter((t) => t.id !== draftId || t.lastUserMessageAt != null)
    seedThreadActivity(threads)
    useThreadStatusStore.getState().registerThreads(threads)
    set((state) => ({
      agentsByProject: { ...state.agentsByProject, [projectId]: agentsRes.agents },
      threadsByProject: { ...state.threadsByProject, [projectId]: threads }
    }))
  },

  reorderProject(fromId, toId, after) {
    set((state) => ({ projects: moveProject(state.projects, fromId, toId, after) }))
  },

  async toggleProject(projectId) {
    const next = new Set(get().expandedProjectIds)
    const willExpand = !next.has(projectId)
    if (willExpand) next.add(projectId)
    else next.delete(projectId)
    set({ expandedProjectIds: next })
    if (willExpand) await get().loadProjectChildren(projectId)
  },

  async createProject(input) {
    const daemon = get().daemon
    if (!daemon) throw new Error('Daemon unavailable')
    const result = await daemonFetch<CreateProjectResult>(daemon, '/api/projects', {
      method: 'POST',
      body: JSON.stringify(input)
    })
    const { project, manager, thread } = result
    window.cowooDesktop?.recordUsage({
      name: 'project_created',
      workspace_mode: project.defaultWorkspaceMode,
      repository_count: usageRepositoryCount(project.repos.length)
    })
    useUiShellStore.getState().setWorkspaceView('chat')
    useExternalSessionsStore.getState().closeExternalSession(daemon)
    useThreadStatusStore.getState().registerThreads([thread])
    set((state) => ({
      projects: [project, ...state.projects],
      activeProjectId: project.id,
      activeThreadId: null,
      pendingDirectAgentId: null,
      agentsByProject: { ...state.agentsByProject, [project.id]: [manager] },
      threadsByProject: { ...state.threadsByProject, [project.id]: [thread] },
      expandedProjectIds: new Set([...state.expandedProjectIds, project.id])
    }))
    return result
  },

  async updateProject(projectId, input) {
    const daemon = get().daemon
    if (!daemon) return null
    const { project } = await daemonFetch<{ project: Project }>(
      daemon,
      `/api/projects/${projectId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input)
      }
    )
    set((state) => ({
      projects: state.projects.map((item) => (item.id === project.id ? project : item))
    }))
    return project
  },

  async createAgent(projectId, input) {
    const daemon = get().daemon
    if (!daemon) throw new Error('Daemon unavailable')
    const result = await daemonFetch<{ agent: Agent; thread: Thread }>(
      daemon,
      `/api/projects/${projectId}/agents`,
      {
        method: 'POST',
        body: JSON.stringify(input)
      }
    )
    get().upsertAgent(result.agent)
    get().upsertThread(result.thread)
    return result
  },

  async updateAgentOptions(agentId, projectId, patch) {
    const daemon = get().daemon
    if (!daemon) return
    const { agent } = await daemonFetch<{ agent: Agent }>(daemon, `/api/agents/${agentId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    })
    get().upsertAgent(agent)
    if (projectId && !agent.projectId) await get().loadProjectChildren(projectId)
  },

  async setAgentArchived(agentId, archived) {
    const daemon = get().daemon
    if (!daemon) throw new Error('Daemon unavailable')
    const input: SetAgentArchivedInput = { archived }
    const { agent } = await daemonFetch<{ agent: Agent }>(
      daemon,
      `/api/agents/${agentId}/archive`,
      {
        method: 'PATCH',
        body: JSON.stringify(input)
      }
    )
    get().upsertAgent(agent)
    return agent
  },

  upsertAgent(agent) {
    set((state) => {
      const agentsByProject = { ...state.agentsByProject }
      const projects = agent.projectId ? [agent.projectId] : Object.keys(agentsByProject)
      for (const id of projects) {
        const agents = agentsByProject[id]
        if (agents && (agent.projectId || agents.some((item) => item.id === agent.id))) {
          agentsByProject[id] = upsertById(agents, agent)
        }
      }
      return { agentsByProject }
    })
  },

  upsertThread(thread) {
    const draft = get().taskThreadDrafts[thread.projectId]
    if (draft?.thread?.id === thread.id && thread.lastUserMessageAt === undefined) return
    if (thread.activity) seedThreadActivity([thread])
    useThreadStatusStore.getState().registerThreads([thread])
    set((state) => {
      const existing = state.threadsByProject[thread.projectId]
      return existing
        ? {
            threadsByProject: {
              ...state.threadsByProject,
              [thread.projectId]: upsertById(existing, thread, true)
            }
          }
        : state
    })
  },

  updateThreadStatus(threadId, status) {
    set((state) => {
      const next = patchThreadStatusInRecord(state.threadsByProject, threadId, status)
      return next ? { threadsByProject: next } : state
    })
  }
}))

useWorkspaceStore.subscribe(persistWorkspaceNavigation)
