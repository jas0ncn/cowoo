import {
  LocalThreadWorkspaceInputSchema,
  ThreadAgentOverridesSchema,
  type LocalThreadWorkspaceInput,
  type Thread,
  type ThreadAgentOverrides
} from '@cowoo/shared'
import type { StateCreator } from 'zustand'
import { daemonFetch } from '@/lib/daemon-client'
import { useComposerAttachmentsStore } from './composer-attachments-store'
import { composerDraftKey } from './composer-drafts'
import { useExternalSessionsStore } from './external-sessions-store'
import { useUiShellStore } from './ui-shell-store'
import type { WorkspaceState } from './workspace-state'

const STORAGE_KEY = 'cowoo.workspace.thread-drafts'

export interface TaskThreadDraft {
  readonly localWorkspace?: LocalThreadWorkspaceInput
  readonly agentOverrides?: ThreadAgentOverrides
  readonly thread?: Thread
}

export function restoreTaskThreadDrafts(): Record<string, TaskThreadDraft> {
  try {
    const records = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<
      string,
      TaskThreadDraft
    >
    return Object.fromEntries(
      Object.entries(records).map(([projectId, draft]) => [
        projectId,
        {
          localWorkspace: LocalThreadWorkspaceInputSchema.safeParse(draft?.localWorkspace).data,
          agentOverrides: ThreadAgentOverridesSchema.safeParse(draft?.agentOverrides).data
        }
      ])
    )
  } catch {
    return {}
  }
}

function persistTaskThreadDrafts(drafts: Record<string, TaskThreadDraft>) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(drafts, (key, value) => (key === 'thread' ? undefined : value))
    )
  } catch {
    /* Draft settings remain available in memory. */
  }
}

type DraftActions = Pick<
  WorkspaceState,
  | 'openTaskThreadDraft'
  | 'updateTaskThreadDraftAgent'
  | 'ensureTaskDraftThread'
  | 'finishTaskThreadDraft'
  | 'discardEmptyTaskDraftThread'
>

export const createTaskThreadDraftActions: StateCreator<WorkspaceState, [], [], DraftActions> = (
  set,
  get
) => {
  const updateDraft = (projectId: string, draft: TaskThreadDraft | undefined) => {
    const drafts = { ...get().taskThreadDrafts }
    if (draft) drafts[projectId] = draft
    else delete drafts[projectId]
    set({ taskThreadDrafts: drafts })
    persistTaskThreadDrafts(drafts)
  }

  return {
    openTaskThreadDraft(projectId, localWorkspace) {
      const state = get()
      const current = state.taskThreadDrafts[projectId]
      const submitting =
        useComposerAttachmentsStore.getState().submittingByDraft[composerDraftKey(projectId, '')]
      if (!submitting && !current?.thread) updateDraft(projectId, { ...current, localWorkspace })
      useUiShellStore.getState().setWorkspaceView('chat')
      useExternalSessionsStore.getState().closeExternalSession(state.daemon)
      set({
        activeProjectId: projectId,
        activeThreadId: null,
        pendingDirectAgentId: null,
        expandedProjectIds: new Set([...state.expandedProjectIds, projectId])
      })
      if (!state.agentsByProject[projectId])
        void state.loadProjectChildren(projectId).catch(() => undefined)
    },

    async updateTaskThreadDraftAgent(projectId, { agentId, ...patch }) {
      const draft = get().taskThreadDrafts[projectId] ?? {}
      if (draft.thread) {
        const daemon = get().daemon
        if (!daemon) throw new Error('Daemon unavailable')
        const { thread } = await daemonFetch<{ thread: Thread }>(
          daemon,
          `/api/threads/${draft.thread.id}/agent-options`,
          {
            method: 'PATCH',
            body: JSON.stringify({ agentId, ...patch })
          }
        )
        updateDraft(projectId, { ...draft, thread, agentOverrides: thread.agentOverrides })
        return
      }
      const agentOverrides = { ...draft.agentOverrides }
      agentOverrides[agentId] = { ...agentOverrides[agentId], ...patch }
      updateDraft(projectId, { ...draft, agentOverrides })
    },

    async ensureTaskDraftThread(projectId) {
      const active = get()
      const draft = active.taskThreadDrafts[projectId] ?? {}
      if (draft.thread) return draft.thread
      if (!active.daemon) throw new Error('Daemon unavailable')
      const { thread } = await daemonFetch<{ thread: Thread }>(
        active.daemon,
        `/api/projects/${projectId}/threads`,
        {
          method: 'POST',
          body: JSON.stringify({
            localWorkspace: draft.localWorkspace,
            agentOverrides: draft.agentOverrides
          })
        }
      )
      updateDraft(projectId, { ...draft, thread })
      return thread
    },

    finishTaskThreadDraft(thread) {
      const projectId = thread.projectId
      const state = get()
      updateDraft(projectId, undefined)
      if (!state.threadsByProject[projectId]?.some((item) => item.id === thread.id))
        state.upsertThread(thread)
      if (
        state.activeProjectId === projectId &&
        !state.activeThreadId &&
        !state.pendingDirectAgentId &&
        useUiShellStore.getState().workspaceView === 'chat' &&
        !useExternalSessionsStore.getState().activeExternalSession
      )
        state.selectThread(projectId, thread.id)
    },

    async discardEmptyTaskDraftThread(thread) {
      const { daemon, taskThreadDrafts } = get()
      const draft = taskThreadDrafts[thread.projectId]
      if (!daemon || draft?.thread?.id !== thread.id) return
      try {
        await daemonFetch(daemon, `/api/threads/${thread.id}`, { method: 'DELETE' })
        updateDraft(thread.projectId, { ...draft, thread: undefined })
      } catch {
        /* Reuse the prepared thread on retry when cleanup fails. */
      }
    }
  }
}
