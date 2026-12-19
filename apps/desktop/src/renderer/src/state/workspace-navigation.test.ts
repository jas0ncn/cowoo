import { CHIEF_THREAD_ID, type Project } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import type { WorkspaceState } from './workspace-state'
import {
  moveProject,
  orderProjects,
  persistWorkspaceNavigation,
  restoreWorkspaceNavigation,
  restoreWorkspaceState
} from './workspace-navigation'

const project = (id: string) => ({ id }) as Project
it('reorders projects, ignores removed projects and appends new ones', () => {
  const initial = [project('a'), project('b'), project('c')]
  expect(moveProject(initial, 'a', 'c', true).map((p) => p.id)).toEqual(['b', 'c', 'a'])
  expect(moveProject(initial, 'c', 'a', false).map((p) => p.id)).toEqual(['c', 'a', 'b'])
  expect(moveProject(initial, 'a', 'b', false)).toBe(initial)
  expect(orderProjects(initial, ['c', 'missing', 'a']).map((p) => p.id)).toEqual(['c', 'a', 'b'])
})

it.each([null, 'a2', 'archived', 'deleted'])(
  'opens Woo while restoring sidebar layout after selection %s',
  async (activeThreadId) => {
    const data = new Map<string, string>()
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value)
    } as unknown as Storage
    vi.stubGlobal('localStorage', storage)
    try {
      storage.setItem(
        'cowoo.workspace.navigation',
        JSON.stringify({
          projectOrder: ['b', 'a'],
          expandedProjectIds: ['b', 'removed'],
          expandedThreadListProjectIds: ['a'],
          activeProjectId: 'a',
          activeThreadId,
          pendingDirectAgentId: 'lead'
        })
      )
      const state = { loadProjectChildren: vi.fn() } as unknown as WorkspaceState
      await restoreWorkspaceState(
        [project('a'), project('b'), project('c')],
        (patch) => Object.assign(state, patch),
        () => state
      )
      expect(state.projects.map((p) => p.id)).toEqual(['b', 'a', 'c'])
      expect([...state.expandedProjectIds]).toEqual(['b'])
      expect([...state.expandedThreadListProjectIds]).toEqual(['a'])
      expect(state.expandedArchivedProjectIds.size).toBe(0)
      expect(state.loadProjectChildren).toHaveBeenCalledExactlyOnceWith('b')
      expect(state).toMatchObject({
        activeProjectId: null,
        activeThreadId: CHIEF_THREAD_ID,
        pendingDirectAgentId: null
      })
      state.bootstrapped = true
      const expanded = { ...state, expandedThreadListProjectIds: new Set(['a', 'b']) }
      persistWorkspaceNavigation(expanded, state)
      expect(restoreWorkspaceNavigation(storage)?.expandedThreadListProjectIds).toEqual(['a', 'b'])
      persistWorkspaceNavigation(state, expanded)
      expect(restoreWorkspaceNavigation(storage)?.expandedThreadListProjectIds).toEqual(['a'])
    } finally {
      vi.unstubAllGlobals()
    }
  }
)

it.each([null, 'invalid'])('opens Woo on an empty workspace with navigation %s', async (saved) => {
  vi.stubGlobal('localStorage', { getItem: () => saved })
  try {
    const state = {} as WorkspaceState
    await restoreWorkspaceState(
      [],
      (patch) => Object.assign(state, patch),
      () => state
    )
    expect(state.activeThreadId).toBe(CHIEF_THREAD_ID)
    expect(state.expandedProjectIds.size).toBe(0)
  } finally {
    vi.unstubAllGlobals()
  }
})
