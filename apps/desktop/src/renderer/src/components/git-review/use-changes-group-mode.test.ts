import type { ThreadGitStatusResponse } from '@cowoo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FloatingGitChangesHeader } from './FloatingGitChangesHeader'
import {
  commitAutoChangesGroupMode,
  readEffectiveChangesGroupMode,
  resetChangesGroupPreferences,
  setManualChangesGroupMode
} from './use-changes-group-mode'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key
  })
}))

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

  it('defaults task threads and direct chats to agent (Members) mode when no manual preference exists', () => {
    const taskStatus = makeStatus('th-task', ['ag-fe'])
    expect(
      readEffectiveChangesGroupMode({
        threadId: 'th-task',
        directAgentId: null,
        status: taskStatus
      })
    ).toBe('agent')

    const dmUnattributedStatus = makeStatus('th-dm', ['ag-other', null])
    expect(
      readEffectiveChangesGroupMode({
        threadId: 'th-dm',
        directAgentId: 'ag-fe',
        status: dmUnattributedStatus
      })
    ).toBe('agent')

    expect(
      commitAutoChangesGroupMode({
        threadId: 'th-dm',
        directAgentId: 'ag-fe',
        status: dmUnattributedStatus,
        loading: false,
        visible: true
      })
    ).toBe('agent')
  })

  it('does not auto-commit while loading or when working tree is clean', () => {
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

  it('preserves manual switch to repo mode across refreshes and remounts, isolated per thread', () => {
    const statusA = makeStatus('th-a', ['ag-fe'])
    const statusB = makeStatus('th-b', ['ag-be'])

    setManualChangesGroupMode('th-a', 'repo')

    // Subsequent auto-commit attempt or status refresh must not override manual choice.
    expect(
      commitAutoChangesGroupMode({
        threadId: 'th-a',
        directAgentId: 'ag-fe',
        status: statusA,
        loading: false,
        visible: true
      })
    ).toBeNull()
    expect(
      readEffectiveChangesGroupMode({
        threadId: 'th-a',
        directAgentId: 'ag-fe',
        status: statusA
      })
    ).toBe('repo')

    // Another thread keeps the default Members view independently.
    expect(
      readEffectiveChangesGroupMode({
        threadId: 'th-b',
        directAgentId: null,
        status: statusB
      })
    ).toBe('agent')
  })

  it('renders Members before Repos in FloatingGitChangesHeader working mode', () => {
    const html = renderToStaticMarkup(
      createElement(FloatingGitChangesHeader, {
        hasStatus: true,
        totalFiles: 2,
        totalRepos: 1,
        topMode: 'working',
        historySubView: 'commits',
        commitSearchOpen: false,
        groupMode: 'agent',
        treeMode: true,
        loading: false,
        pinned: false,
        canPin: true,
        onChangeTopMode: () => {},
        onToggleCommitSearch: () => {},
        onChangeGroupMode: () => {},
        onToggleTreeMode: () => {},
        onRefresh: () => {},
        onTogglePin: () => {}
      })
    )
    expect(html.indexOf('Members')).toBeGreaterThan(-1)
    expect(html.indexOf('Repos')).toBeGreaterThan(-1)
    expect(html.indexOf('Members')).toBeLessThan(html.indexOf('Repos'))
  })
})
