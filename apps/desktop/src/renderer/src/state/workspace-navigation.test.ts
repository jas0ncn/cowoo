import type { Agent, Project, Thread } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import type { WorkspaceState } from './workspace-state'
import {
  moveProject,
  orderProjects,
  persistWorkspaceNavigation,
  restoreWorkspaceNavigation,
  restoreWorkspaceState,
  saveWorkspaceNavigation
} from './workspace-navigation'

const project = (id: string) => ({ id }) as Project
const thread = (id: string) => ({ id }) as Thread
const agent = (id: string) => ({ id }) as Agent

it('reorders projects, ignores removed projects and appends new ones', () => {
  const initial = [project('a'), project('b'), project('c')]
  expect(moveProject(initial, 'a', 'c', true).map((p) => p.id)).toEqual(['b', 'c', 'a'])
  expect(moveProject(initial, 'c', 'a', false).map((p) => p.id)).toEqual(['c', 'a', 'b'])
  expect(moveProject(initial, 'a', 'b', false)).toBe(initial)
  expect(orderProjects(initial, ['c', 'missing', 'a']).map((p) => p.id)).toEqual(['c', 'a', 'b'])
})

it('restores collapsed and expanded projects and validates saved thread selection', async () => {
  const data = new Map<string, string>()
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value)
  } as unknown as Storage
  vi.stubGlobal('localStorage', storage)
  try {
    saveWorkspaceNavigation(storage, {
      projectOrder: ['b', 'a'],
      expandedProjectIds: ['b', 'removed'],
      expandedThreadListProjectIds: ['a'],
      activeProjectId: 'a',
      activeThreadId: 'a2',
      pendingDirectAgentId: null
    })
    const state = {
      agentsByProject: {},
      threadsByProject: {},
      loadProjectChildren: vi.fn(async (id: string) => {
        state.threadsByProject[id] = [thread(`${id}1`), thread(`${id}2`)]
        state.agentsByProject[id] = [agent('lead')]
      })
    } as unknown as WorkspaceState
    await restoreWorkspaceState(
      [project('a'), project('b'), project('c')],
      (patch) => Object.assign(state, patch),
      () => state
    )
    expect(state.projects.map((p) => p.id)).toEqual(['b', 'a', 'c'])
    expect([...state.expandedProjectIds]).toEqual(['b'])
    expect([...state.expandedThreadListProjectIds]).toEqual(['a'])
    expect(state.loadProjectChildren).toHaveBeenCalledTimes(2)
    expect(state.activeThreadId).toBe('a2')
    state.bootstrapped = true
    const expanded = { ...state, expandedThreadListProjectIds: new Set(['a', 'b']) }
    persistWorkspaceNavigation(expanded, state)
    expect(restoreWorkspaceNavigation(storage)?.expandedThreadListProjectIds).toEqual(['a', 'b'])
    persistWorkspaceNavigation(state, expanded)
    expect(restoreWorkspaceNavigation(storage)?.expandedThreadListProjectIds).toEqual(['a'])
    saveWorkspaceNavigation(storage, {
      projectOrder: ['a'],
      expandedProjectIds: [],
      expandedThreadListProjectIds: [],
      activeProjectId: 'a',
      activeThreadId: 'deleted',
      pendingDirectAgentId: null
    })
    await restoreWorkspaceState(
      [project('a')],
      (patch) => Object.assign(state, patch),
      () => state
    )
    expect(state.activeThreadId).toBe('a1')
    expect(state.expandedProjectIds.size).toBe(0)
    expect(state.expandedThreadListProjectIds.size).toBe(0)
    storage.setItem(
      'cowoo.workspace.navigation',
      JSON.stringify({
        projectOrder: ['a'],
        expandedProjectIds: [],
        activeProjectId: 'a',
        activeThreadId: null,
        pendingDirectAgentId: 'lead'
      })
    )
    await restoreWorkspaceState(
      [project('a')],
      (patch) => Object.assign(state, patch),
      () => state
    )
    expect(state.activeThreadId).toBeNull()
    expect(state.pendingDirectAgentId).toBe('lead')
    expect(state.expandedThreadListProjectIds.size).toBe(0)
    data.set('cowoo.workspace.navigation', 'invalid')
    expect(restoreWorkspaceNavigation(storage)).toBeNull()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('keeps archived sections collapsed on restart unless saved active thread is archived (AC-11e)', async () => {
  const data = new Map<string, string>()
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value)
  } as unknown as Storage
  vi.stubGlobal('localStorage', storage)
  try {
    const activeThread = {
      id: 't-active',
      projectId: 'p1',
      title: 'Active',
      pinned: false,
      workspaceMode: 'local',
      worktrees: [],
      status: 'idle',
      archivedAt: null,
      createdAt: 100,
      updatedAt: 100
    } as Thread
    const archivedThread = {
      id: 't-arch',
      projectId: 'p1',
      title: 'Archived',
      pinned: false,
      workspaceMode: 'local',
      worktrees: [],
      status: 'archived',
      archivedAt: 200,
      createdAt: 50,
      updatedAt: 50
    } as Thread

    // Case 1: saved active thread is archived -> opens archived readonly view & expands archived group.
    saveWorkspaceNavigation(storage, {
      projectOrder: ['p1'],
      expandedProjectIds: [],
      expandedThreadListProjectIds: [],
      activeProjectId: 'p1',
      activeThreadId: 't-arch',
      pendingDirectAgentId: null
    })
    const state = {
      agentsByProject: {},
      threadsByProject: {},
      expandedProjectIds: new Set<string>(),
      expandedArchivedProjectIds: new Set<string>(),
      loadProjectChildren: vi.fn(async (id: string) => {
        state.threadsByProject[id] = [archivedThread, activeThread]
        state.agentsByProject[id] = [agent('lead')]
      })
    } as unknown as WorkspaceState

    await restoreWorkspaceState(
      [project('p1')],
      (patch) => Object.assign(state, patch),
      () => state
    )
    expect(state.activeThreadId).toBe('t-arch')
    expect(state.expandedProjectIds.has('p1')).toBe(true)
    expect(state.expandedArchivedProjectIds.has('p1')).toBe(true)

    // Case 2: saved active thread was deleted -> falls back to active task thread & keeps archived collapsed.
    saveWorkspaceNavigation(storage, {
      projectOrder: ['p1'],
      expandedProjectIds: ['p1'],
      expandedThreadListProjectIds: [],
      activeProjectId: 'p1',
      activeThreadId: 'gone',
      pendingDirectAgentId: null
    })
    await restoreWorkspaceState(
      [project('p1')],
      (patch) => Object.assign(state, patch),
      () => state
    )
    expect(state.activeThreadId).toBe('t-active')
    expect(state.expandedArchivedProjectIds.size).toBe(0)
  } finally {
    vi.unstubAllGlobals()
  }
})
