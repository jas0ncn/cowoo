import type { Agent, DaemonRuntimeInfo, ReorderProjectAgentsResponse } from '@cowoo/shared'
import { describe, expect, it, vi } from 'vitest'
import {
  applyActiveAgentOrder,
  createProjectAgentOrderActions,
  type ProjectAgentOrderActionOptions
} from './project-agent-order'
import type { WorkspaceState } from './workspace-state'

function makeAgent(id: string, archivedAt: number | null = null): Agent {
  return {
    id,
    scope: id === 'lead' ? 'builtin' : 'project',
    projectId: 'proj-1',
    name: id.toUpperCase(),
    scopeSummary: '',
    archivedAt,
    engine: 'claude',
    transport: 'claude-sdk',
    model: null,
    config: {},
    createdAt: 1,
    updatedAt: 1
  }
}

const DAEMON: DaemonRuntimeInfo = {
  pid: 1,
  host: '127.0.0.1',
  port: 41234,
  token: 'test-token-1234567890',
  startedAt: 1,
  appVersion: '0.14.1'
}

function createHarness(initialAgents: Agent[], options?: ProjectAgentOrderActionOptions) {
  let state = {
    daemon: DAEMON,
    agentsByProject: { 'proj-1': initialAgents },
    loadProjectChildren: vi.fn(async () => undefined)
  } as unknown as WorkspaceState

  const set = (
    updater: Partial<WorkspaceState> | ((prev: WorkspaceState) => Partial<WorkspaceState>)
  ) => {
    const patch = typeof updater === 'function' ? updater(state) : updater
    state = { ...state, ...patch }
  }
  const get = () => state
  const actions = createProjectAgentOrderActions(set as never, get, options)
  return {
    actions,
    getState: () => state,
    setAgents: (agents: Agent[]) => {
      state = { ...state, agentsByProject: { ...state.agentsByProject, 'proj-1': agents } }
    }
  }
}

describe('project-agent-order state actions', () => {
  it('preserves array reference when order is unchanged and keeps archived agents at tail', () => {
    const agents = [makeAgent('lead'), makeAgent('dev'), makeAgent('old', 100)]
    expect(applyActiveAgentOrder(agents, ['lead', 'dev'])).toBe(agents)

    const reordered = applyActiveAgentOrder(agents, ['dev', 'lead'])
    expect(reordered).not.toBe(agents)
    expect(reordered.map((a) => a.id)).toEqual(['dev', 'lead', 'old'])
  })

  it('skips HTTP persistence on no-op reorder', async () => {
    const persist = vi.fn()
    const { actions } = createHarness([makeAgent('lead'), makeAgent('dev')], { persist })
    await actions.reorderProjectAgents('proj-1', ['lead', 'dev'])
    expect(persist).not.toHaveBeenCalled()
  })

  it('coalesces rapid reorders into single-flight sequential saves and suppresses WS echoes while in-flight', async () => {
    const calls: string[][] = []
    let resolveFirst!: (value: ReorderProjectAgentsResponse) => void
    let resolveSecond!: (value: ReorderProjectAgentsResponse) => void
    const persist = vi.fn((_daemon, _projectId, input) => {
      calls.push([...input.agentIds])
      if (calls.length === 1) {
        return new Promise<ReorderProjectAgentsResponse>((resolve) => {
          resolveFirst = resolve
        })
      }
      return new Promise<ReorderProjectAgentsResponse>((resolve) => {
        resolveSecond = resolve
      })
    })

    const lead = makeAgent('lead')
    const dev = makeAgent('dev')
    const qa = makeAgent('qa')
    const { actions, getState } = createHarness([lead, dev, qa], { persist })

    const p1 = actions.reorderProjectAgents('proj-1', ['dev', 'lead', 'qa'])
    const p2 = actions.reorderProjectAgents('proj-1', ['dev', 'qa', 'lead'])
    const p3 = actions.reorderProjectAgents('proj-1', ['qa', 'dev', 'lead'])

    expect(getState().agentsByProject['proj-1']!.map((a) => a.id)).toEqual(['qa', 'dev', 'lead'])
    expect(calls).toEqual([['dev', 'lead', 'qa']])

    // Intermediate WS echo while in-flight is suppressed so optimistic UI does not jump backward.
    actions.applyProjectAgentOrder('proj-1', ['dev', 'lead', 'qa'])
    expect(getState().agentsByProject['proj-1']!.map((a) => a.id)).toEqual(['qa', 'dev', 'lead'])

    resolveFirst({ agents: [dev, lead, qa], agentIds: ['dev', 'lead', 'qa'] })
    await Promise.resolve()
    await Promise.resolve()

    expect(calls).toEqual([
      ['dev', 'lead', 'qa'],
      ['qa', 'dev', 'lead']
    ])

    resolveSecond({ agents: [qa, dev, lead], agentIds: ['qa', 'dev', 'lead'] })
    await Promise.all([p1, p2, p3])
    expect(getState().agentsByProject['proj-1']!.map((a) => a.id)).toEqual(['qa', 'dev', 'lead'])
  })

  it('rolls back to baseline order on failure while preserving concurrently arrived agents', async () => {
    let rejectRequest!: (err: Error) => void
    const persist = vi.fn(
      () =>
        new Promise<ReorderProjectAgentsResponse>((_resolve, reject) => {
          rejectRequest = reject
        })
    )
    const lead = makeAgent('lead')
    const dev = makeAgent('dev')
    const qa = makeAgent('qa')
    const { actions, getState, setAgents } = createHarness([lead, dev], { persist })

    const pending = actions.reorderProjectAgents('proj-1', ['dev', 'lead'])
    expect(getState().agentsByProject['proj-1']!.map((a) => a.id)).toEqual(['dev', 'lead'])

    // Simulate concurrent agent_updated arrival while PUT is in flight.
    setAgents([...getState().agentsByProject['proj-1']!, qa])

    rejectRequest(new Error('network error'))
    await expect(pending).rejects.toThrow('network error')

    // Baseline order restored AND concurrent agent `qa` preserved at tail.
    expect(getState().agentsByProject['proj-1']!.map((a) => a.id)).toEqual(['lead', 'dev', 'qa'])
  })

  it('triggers loadProjectChildren when WS order event contains an unknown agent ID', () => {
    const { actions, getState } = createHarness([makeAgent('lead'), makeAgent('dev')])
    actions.applyProjectAgentOrder('proj-1', ['dev', 'lead', 'new-agent'])
    expect(getState().loadProjectChildren).toHaveBeenCalledWith('proj-1')
  })
})
