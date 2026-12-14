import { CHIEF_THREAD_ID, isThreadArchived, type Thread } from '@cowoo/shared'
import type { StateCreator } from 'zustand'
import { composerDraftKey, writeComposerDraft } from './composer-drafts'
import { daemonFetch } from '@/lib/daemon-client'
import { useExternalSessionsStore } from './external-sessions-store'
import { removeThreadActivity, seedThreadActivity } from './thread-activity-store'
import { useThreadArchiveToastStore } from './thread-archive-toast-store'
import { nextActiveThreadAfterDelete } from './thread-focus-target'
import { useThreadStatusStore } from './thread-status-store'
import { useUiShellStore } from './ui-shell-store'
import type { WorkspaceState } from './workspace-state'
import { createThreadArchiveActions } from './workspace-thread-archive-actions'

type ThreadActions = Pick<
  WorkspaceState,
  | 'toggleProjectThreadList'
  | 'toggleProjectArchivedList'
  | 'expandProjectArchivedList'
  | 'selectThread'
  | 'openChief'
  | 'openDirectChat'
  | 'ensureDirectThread'
  | 'createThread'
  | 'branchThread'
  | 'archiveThread'
  | 'unarchiveThread'
  | 'updateThread'
  | 'updateThreadAgentOptions'
  | 'deleteThread'
  | 'removeThread'
>
export const createThreadActions: StateCreator<WorkspaceState, [], [], ThreadActions> = (
  set,
  get,
  api
) => ({
  ...createThreadArchiveActions(set, get, api),

  selectThread(projectId, threadId) {
    useUiShellStore.getState().setWorkspaceView('chat')
    useExternalSessionsStore.getState().closeExternalSession(get().daemon)
    set((state) => {
      const target = state.threadsByProject[projectId]?.find((t) => t.id === threadId)
      const archived = isThreadArchived(target)
      return {
        activeProjectId: projectId,
        activeThreadId: threadId,
        pendingDirectAgentId: null,
        ...(archived && {
          expandedProjectIds: new Set([...state.expandedProjectIds, projectId]),
          expandedArchivedProjectIds: new Set([...state.expandedArchivedProjectIds, projectId])
        })
      }
    })
  },

  openChief() {
    useUiShellStore.getState().setWorkspaceView('chat')
    useExternalSessionsStore.getState().closeExternalSession(get().daemon)
    set({ activeProjectId: null, activeThreadId: CHIEF_THREAD_ID, pendingDirectAgentId: null })
  },

  openDirectChat(projectId, agentId) {
    useUiShellStore.getState().setWorkspaceView('chat')
    useExternalSessionsStore.getState().closeExternalSession(get().daemon)
    const thread = get().threadsByProject[projectId]?.find((item) => item.directAgentId === agentId)
    set({
      activeProjectId: projectId,
      activeThreadId: thread?.id ?? null,
      pendingDirectAgentId: thread ? null : agentId
    })
  },

  async ensureDirectThread(projectId, agentId) {
    const { daemon } = get()
    if (!daemon) throw new Error('Daemon unavailable')
    const { thread } = await daemonFetch<{ thread: Thread }>(
      daemon,
      `/api/projects/${projectId}/agents/${agentId}/direct-thread`,
      { method: 'POST' }
    )
    useUiShellStore.getState().promoteDirectSidebar(projectId, agentId, thread.id)
    get().upsertThread(thread)
    if (get().activeProjectId === projectId && get().pendingDirectAgentId === agentId)
      get().selectThread(projectId, thread.id)
    return thread
  },

  async createThread(projectId, title, draft, localWorkspace) {
    const daemon = get().daemon
    if (!daemon) return null
    const { thread } = await daemonFetch<{ thread: Thread }>(
      daemon,
      `/api/projects/${projectId}/threads`,
      {
        method: 'POST',
        body: JSON.stringify({
          ...(title !== undefined ? { title } : {}),
          ...(localWorkspace ? { localWorkspace } : {})
        })
      }
    )
    if (draft) writeComposerDraft(composerDraftKey(projectId, thread.id), draft)
    useUiShellStore.getState().setWorkspaceView('chat')
    useExternalSessionsStore.getState().closeExternalSession(daemon)
    useThreadStatusStore.getState().registerThreads([thread])
    set((state) => ({
      activeProjectId: projectId,
      activeThreadId: thread.id,
      pendingDirectAgentId: null,
      expandedProjectIds: new Set([...state.expandedProjectIds, projectId]),
      threadsByProject: {
        ...state.threadsByProject,
        [projectId]: [thread, ...(state.threadsByProject[projectId] ?? [])]
      }
    }))
    return thread
  },

  async branchThread(sourceThreadId, sourceMessageId) {
    const daemon = get().daemon
    if (!daemon) return null
    const { thread } = await daemonFetch<{ thread: Thread }>(
      daemon,
      `/api/threads/${sourceThreadId}/branch`,
      {
        method: 'POST',
        body: JSON.stringify({ sourceMessageId })
      }
    )
    seedThreadActivity([thread])
    useThreadStatusStore.getState().registerThreads([thread])
    set((state) => {
      const list = state.threadsByProject[thread.projectId] ?? []
      const exists = list.some((item) => item.id === thread.id)
      return {
        activeProjectId: thread.projectId,
        activeThreadId: thread.id,
        pendingDirectAgentId: null,
        expandedProjectIds: new Set([...state.expandedProjectIds, thread.projectId]),
        threadsByProject: {
          ...state.threadsByProject,
          [thread.projectId]: exists ? list : [thread, ...list]
        }
      }
    })
    return thread
  },

  async deleteThread(thread) {
    const daemon = get().daemon
    if (!daemon) throw new Error('Daemon unavailable')
    await daemonFetch(daemon, `/api/threads/${thread.id}`, { method: 'DELETE' })
    get().removeThread(thread.projectId, thread.id)
  },

  removeThread(projectId, threadId) {
    removeThreadActivity(threadId)
    useThreadStatusStore.getState().removeThread(threadId)
    writeComposerDraft(composerDraftKey(projectId, threadId), '')
    useThreadArchiveToastStore.getState().dismissIfThread(threadId)
    useUiShellStore.getState().removeSidebarSessions(projectId, threadId)
    set((state) => {
      const current = state.threadsByProject[projectId] ?? []
      const deleted = current.find((thread) => thread.id === threadId)
      const threads = current.filter((thread) => thread.id !== threadId)
      return {
        threadsByProject: { ...state.threadsByProject, [projectId]: threads },
        activeThreadId: nextActiveThreadAfterDelete(current, deleted, state.activeThreadId)
      }
    })
  },

  async updateThread(threadId, patch) {
    const daemon = get().daemon
    if (!daemon) return null
    const { thread } = await daemonFetch<{ thread: Thread }>(daemon, `/api/threads/${threadId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    })
    get().upsertThread(thread)
    return thread
  },

  async updateThreadAgentOptions(threadId, patch) {
    const daemon = get().daemon
    if (!daemon) return null
    const { thread } = await daemonFetch<{ thread: Thread }>(
      daemon,
      `/api/threads/${threadId}/agent-options`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch)
      }
    )
    get().upsertThread(thread)
    return thread
  }
})
