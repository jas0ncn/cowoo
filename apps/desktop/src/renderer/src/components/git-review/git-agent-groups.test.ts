import type { RepoGitStatus } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { groupChangesByAgent, hasAgentAttribution } from './git-agent-groups'

describe('groupChangesByAgent', () => {
  it('groups files by agent, marks shared files, and orders agents before human/unattributed', () => {
    const repo: RepoGitStatus = {
      repoId: 'cowoo-2',
      repoName: 'cowoo-2',
      repoPath: '/tmp/cowoo-2',
      workspacePrefix: 'cowoo-2',
      branch: 'main',
      ahead: 0,
      behind: 0,
      staged: [],
      unstaged: [
        {
          path: 'src/shared.ts',
          status: 'modified',
          section: 'unstaged',
          additions: 12,
          deletions: 3,
          attributions: [
            {
              authorKind: 'agent',
              agentId: 'ag-be',
              agentName: 'Backend',
              threadId: 'th-1',
              threadTitle: 'Refactor Git',
              isDirectThread: false,
              messageId: 'm-1',
              linesChanged: 8,
              updatedAt: 200
            },
            {
              authorKind: 'agent',
              agentId: 'ag-fe',
              agentName: 'Frontend',
              threadId: 'th-dm',
              threadTitle: 'Frontend',
              isDirectThread: true,
              messageId: 'm-2',
              linesChanged: 4,
              updatedAt: 100
            }
          ]
        },
        {
          path: 'src/styles.css',
          status: 'modified',
          section: 'unstaged',
          additions: 2,
          deletions: 0,
          attributions: [
            {
              authorKind: 'human',
              agentId: null,
              agentName: null,
              threadId: 'th-1',
              threadTitle: 'Refactor Git',
              isDirectThread: false,
              messageId: null,
              linesChanged: 2,
              updatedAt: 300
            }
          ]
        },
        {
          path: 'README.md',
          status: 'modified',
          section: 'unstaged',
          additions: 1,
          deletions: 0
        }
      ]
    }

    const groups = groupChangesByAgent([repo])
    expect(groups.map((g) => g.key)).toEqual([
      'agent:ag-be',
      'agent:ag-fe',
      'human',
      'unattributed'
    ])
    expect(groups[0]?.entries[0]?.sharedFile).toBe(true)
    expect(groups[1]?.entries[0]?.sharedFile).toBe(true)
    expect(groups[2]?.entries[0]?.sharedFile).toBe(false)
    expect(groups[3]?.entries[0]?.file.path).toBe('README.md')
  })

  it('pins preferredAgentId to index 0 even when another agent has a newer updatedAt', () => {
    const repo: RepoGitStatus = {
      repoId: 'r1',
      repoName: 'cowoo',
      repoPath: '/tmp/cowoo',
      workspacePrefix: 'cowoo',
      branch: 'main',
      ahead: 0,
      behind: 0,
      staged: [],
      unstaged: [
        {
          path: 'src/a.ts',
          status: 'modified',
          section: 'unstaged',
          additions: 5,
          deletions: 1,
          attributions: [
            {
              authorKind: 'agent',
              agentId: 'ag-newer',
              agentName: 'Newer',
              threadId: 'th-1',
              threadTitle: 'Task 1',
              isDirectThread: false,
              messageId: 'm-1',
              linesChanged: 6,
              updatedAt: 900
            }
          ]
        },
        {
          path: 'src/b.ts',
          status: 'modified',
          section: 'unstaged',
          additions: 3,
          deletions: 0,
          attributions: [
            {
              authorKind: 'agent',
              agentId: 'ag-preferred',
              agentName: 'Preferred',
              threadId: 'th-dm',
              threadTitle: 'Preferred',
              isDirectThread: true,
              messageId: 'm-2',
              linesChanged: 3,
              updatedAt: 100
            }
          ]
        }
      ]
    }

    const pinned = groupChangesByAgent([repo], { preferredAgentId: 'ag-preferred' })
    expect(pinned.map((g) => g.key)).toEqual(['agent:ag-preferred', 'agent:ag-newer'])

    const defaultOrder = groupChangesByAgent([repo])
    expect(defaultOrder.map((g) => g.key)).toEqual(['agent:ag-newer', 'agent:ag-preferred'])

    const missingPreferred = groupChangesByAgent([repo], { preferredAgentId: 'ag-absent' })
    expect(missingPreferred.map((g) => g.key)).toEqual(['agent:ag-newer', 'agent:ag-preferred'])

    const nullPreferred = groupChangesByAgent([repo], { preferredAgentId: null })
    expect(nullPreferred.map((g) => g.key)).toEqual(['agent:ag-newer', 'agent:ag-preferred'])
  })
})

describe('hasAgentAttribution', () => {
  it('detects matching staged and unstaged agent attributions and ignores other authors', () => {
    const repo: RepoGitStatus = {
      repoId: 'r1',
      repoName: 'cowoo',
      repoPath: '/tmp/cowoo',
      workspacePrefix: 'cowoo',
      branch: 'main',
      ahead: 0,
      behind: 0,
      staged: [
        {
          path: 'src/staged.ts',
          status: 'modified',
          section: 'staged',
          additions: 2,
          deletions: 0,
          attributions: [
            {
              authorKind: 'agent',
              agentId: 'ag-staged',
              agentName: 'Staged',
              threadId: 'th-1',
              threadTitle: 'Task',
              isDirectThread: false,
              messageId: 'm-1',
              linesChanged: 2,
              updatedAt: 100
            }
          ]
        }
      ],
      unstaged: [
        {
          path: 'src/unstaged.ts',
          status: 'modified',
          section: 'unstaged',
          additions: 1,
          deletions: 0,
          attributions: [
            {
              authorKind: 'agent',
              agentId: 'ag-unstaged',
              agentName: 'Unstaged',
              threadId: 'th-2',
              threadTitle: 'Direct',
              isDirectThread: true,
              messageId: 'm-2',
              linesChanged: 1,
              updatedAt: 200
            }
          ]
        },
        {
          path: 'src/human.ts',
          status: 'modified',
          section: 'unstaged',
          additions: 1,
          deletions: 0,
          attributions: [
            {
              authorKind: 'human',
              agentId: null,
              agentName: null,
              threadId: 'th-1',
              threadTitle: 'Task',
              isDirectThread: false,
              messageId: null,
              linesChanged: 1,
              updatedAt: 300
            }
          ]
        },
        {
          path: 'src/plain.ts',
          status: 'modified',
          section: 'unstaged',
          additions: 1,
          deletions: 0
        }
      ]
    }

    expect(hasAgentAttribution([repo], 'ag-staged')).toBe(true)
    expect(hasAgentAttribution([repo], 'ag-unstaged')).toBe(true)
    expect(hasAgentAttribution([repo], 'ag-other')).toBe(false)
    expect(hasAgentAttribution([repo], null)).toBe(false)
    expect(hasAgentAttribution([repo], undefined)).toBe(false)
  })
})
