import type { DaemonRuntimeInfo, Thread } from '@cowoo/shared'
import { afterEach, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { WorkspaceState } from './workspace-state'
import { createTaskThreadDraftActions, restoreTaskThreadDrafts } from './workspace-thread-drafts'

vi.mock('./ui-shell-store', () => ({
  useUiShellStore: { getState: () => ({ workspaceView: 'chat', setWorkspaceView: vi.fn() }) }
}))
vi.mock('./external-sessions-store', () => ({
  useExternalSessionsStore: { getState: () => ({ closeExternalSession: vi.fn() }) }
}))

afterEach(() => vi.unstubAllGlobals())

const daemon = { host: '127.0.0.1', port: 3141, token: 'test-token' } as DaemonRuntimeInfo
const thread = { id: 'new-thread', projectId: 'project' } as Thread

it('opens a project draft locally, then provisions and lists it on first send', async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value)
  })
  const fetch = vi.fn(async () => Response.json({ thread }, { status: 201 }))
  vi.stubGlobal('fetch', fetch)
  const upsertThread = vi.fn()
  const selectThread = vi.fn()
  const store = createStore<WorkspaceState>(
    (set, get, api) =>
      ({
        daemon,
        taskThreadDrafts: {},
        threadsByProject: { project: [] },
        agentsByProject: { project: [] },
        expandedProjectIds: new Set(),
        activeThreadId: 'previous-thread',
        upsertThread,
        selectThread,
        ...createTaskThreadDraftActions(set, get, api)
      }) as unknown as WorkspaceState
  )

  store.getState().openTaskThreadDraft('project', { mode: 'existing', path: 'subfolder' })
  await store
    .getState()
    .updateTaskThreadDraftAgent('project', { agentId: 'lead', model: 'model-a' })
  expect(fetch).not.toHaveBeenCalled()
  expect(store.getState().activeThreadId).toBeNull()
  expect(restoreTaskThreadDrafts().project).toEqual({
    localWorkspace: { mode: 'existing', path: 'subfolder' },
    agentOverrides: { lead: { model: 'model-a' } }
  })

  await expect(store.getState().ensureTaskDraftThread('project')).resolves.toEqual(thread)
  await expect(store.getState().ensureTaskDraftThread('project')).resolves.toEqual(thread)
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining('/api/projects/project/threads'),
    expect.objectContaining({ body: JSON.stringify(restoreTaskThreadDrafts().project) })
  )
  expect(upsertThread).not.toHaveBeenCalled()
  expect(selectThread).not.toHaveBeenCalled()

  store.getState().finishTaskThreadDraft(thread)
  expect(upsertThread).toHaveBeenCalledExactlyOnceWith(thread)
  expect(selectThread).toHaveBeenCalledExactlyOnceWith('project', thread.id)
  expect(restoreTaskThreadDrafts()).toEqual({})
})
