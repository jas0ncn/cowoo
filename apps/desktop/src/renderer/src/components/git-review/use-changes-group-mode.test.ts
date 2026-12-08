import type { ThreadGitStatusResponse } from '@cowoo/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  commitAutoChangesGroupMode,
  readEffectiveChangesGroupMode,
  resetChangesGroupPreferences,
  setManualChangesGroupMode
} from './use-changes-group-mode'

function makeStatus(
  threadId: string,
  agentIds: readonly (string | null)[]
): ThreadGitStatusResponse {
  return {
    threadId,
    workspaceMode: 'local',
    totalFiles: agentIds.length,
    totalStaged: 0,
    totalUnstaged: agentIds.length,
    repos: [
      {
        repoId: 'r1',
        repoName: 'cowoo',
        repoPath: '/tmp/cowoo',
        workspacePrefix: 'cowoo',
        branch: 'main',
        ahead: 0,
        behind: 0,
        staged: [],
        unstaged: agentIds.map((agentId, idx) => ({
          path: `src/file-${idx}.ts`,
          status: 'modified',
          section: 'unstaged',
          additions: 1,
          deletions: 0,
          attributions: agentId
            ? [
                {
                  authorKind: 'agent',
                  agentId,
                  agentName: agentId,
                  threadId,
                  threadTitle: agentId,
                  isDirectThread: true,
                  messageId: `m-${idx}`,
                  linesChanged: 1,
                  updatedAt: 100 + idx
                }
              ]
            : undefined
        }))
      }
    ]
  }
}

describe('use-changes-group-mode state machine', () => {
  beforeEach(() => {
    resetChangesGroupPreferences()
  })

  it('defaults direct chat to agent mode on first settled open when current agent has attributed edits', () => {
    const status = makeStatus('th-dm', ['ag-fe'])
    expect(
      readEffectiveChangesGroupMode({ threadId: 'th-dm', directAgentId: 'ag-fe', status })
    ).toBe('agent')

    const committed = commitAutoChangesGroupMode({
      threadId: 'th-dm',
      directAgentId: 'ag-fe',
      status,
      loading: false,
      visible: true
    })
    expect(committed).toBe('agent')
    expect(
      readEffectiveChangesGroupMode({
        threadId: 'th-dm',
        directAgentId: 'ag-fe',
        status: makeStatus('th-dm', ['ag-other'])
      })
    ).toBe('agent')
  })

  it('defaults direct chat to repo mode when no dirty files belong to the active direct agent', () => {
    const status = makeStatus('th-dm', ['ag-other', null])
    expect(
      readEffectiveChangesGroupMode({ threadId: 'th-dm', directAgentId: 'ag-fe', status })
    ).toBe('repo')

    const committed = commitAutoChangesGroupMode({
      threadId: 'th-dm',
      directAgentId: 'ag-fe',
      status,
      loading: false,
      visible: true
    })
    expect(committed).toBe('repo')
  })

  it('does not prematurely lock repo mode while loading or when working tree is clean', () => {
    const cleanStatus = makeStatus('th-dm', [])
    expect(
      commitAutoChangesGroupMode({
        threadId: 'th-dm',
        directAgentId: 'ag-fe',
        status: cleanStatus,
        loading: false,
        visible: true
      })
    ).toBeNull()

    const dirtyStatus = makeStatus('th-dm', ['ag-fe'])
    expect(
      commitAutoChangesGroupMode({
        threadId: 'th-dm',
        directAgentId: 'ag-fe',
        status: dirtyStatus,
        loading: true,
        visible: true
      })
    ).toBeNull()

    expect(
      commitAutoChangesGroupMode({
        threadId: 'th-dm',
        directAgentId: 'ag-fe',
        status: dirtyStatus,
        loading: false,
        visible: true
      })
    ).toBe('agent')
  })

  it('preserves manual toggle across refreshes and remounts, isolated per thread', () => {
    const statusA = makeStatus('th-dm-a', ['ag-fe'])
    const statusB = makeStatus('th-dm-b', ['ag-be'])

    commitAutoChangesGroupMode({
      threadId: 'th-dm-a',
      directAgentId: 'ag-fe',
      status: statusA,
      loading: false,
      visible: true
    })
    setManualChangesGroupMode('th-dm-a', 'repo')

    // Subsequent auto-commit attempt or status refresh must not override manual choice.
    expect(
      commitAutoChangesGroupMode({
        threadId: 'th-dm-a',
        directAgentId: 'ag-fe',
        status: statusA,
        loading: false,
        visible: true
      })
    ).toBeNull()
    expect(
      readEffectiveChangesGroupMode({
        threadId: 'th-dm-a',
        directAgentId: 'ag-fe',
        status: statusA
      })
    ).toBe('repo')

    // Another direct chat computes its own independent default.
    expect(
      readEffectiveChangesGroupMode({
        threadId: 'th-dm-b',
        directAgentId: 'ag-be',
        status: statusB
      })
    ).toBe('agent')
  })

  it('always defaults task threads to repo mode and respects manual toggle', () => {
    const status = makeStatus('th-task', ['ag-fe'])
    expect(
      readEffectiveChangesGroupMode({ threadId: 'th-task', directAgentId: null, status })
    ).toBe('repo')
    expect(
      commitAutoChangesGroupMode({
        threadId: 'th-task',
        directAgentId: null,
        status,
        loading: false,
        visible: true
      })
    ).toBeNull()

    setManualChangesGroupMode('th-task', 'agent')
    expect(
      readEffectiveChangesGroupMode({ threadId: 'th-task', directAgentId: null, status })
    ).toBe('agent')
  })
})
