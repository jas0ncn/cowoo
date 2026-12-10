import type { Agent, GitDiffLineAttribution, Thread } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { parseUnifiedPatch } from './diff-patch-parser'
import {
  buildDiffQuoteFromSelection,
  extractSelectedLines,
  resolveDiffRoutingOptions,
  resolveHunkPrimaryAttribution
} from './diff-selection-routing'

const samplePatch = [
  '@@ -10,4 +10,6 @@ export function demo() {',
  ' const a = 1',
  '-const b = 2',
  '+const b = 20',
  '+const c = 30',
  '+const d = 40',
  ' return a + b'
].join('\n')

const agents: Agent[] = [
  {
    id: 'ag-lead',
    scope: 'project',
    projectId: 'p1',
    name: 'Lead',
    scopeSummary: '',
    archivedAt: null,
    engine: 'claude',
    transport: 'claude-sdk',
    model: null,
    config: {},
    createdAt: 1,
    updatedAt: 1
  },
  {
    id: 'ag-be',
    scope: 'project',
    projectId: 'p1',
    name: 'Backend',
    scopeSummary: '',
    archivedAt: null,
    engine: 'codex',
    transport: 'codex-app-server',
    model: null,
    config: {},
    createdAt: 1,
    updatedAt: 1
  },
  {
    id: 'ag-fe',
    scope: 'project',
    projectId: 'p1',
    name: 'Frontend',
    scopeSummary: '',
    archivedAt: null,
    engine: 'claude',
    transport: 'claude-sdk',
    model: null,
    config: {},
    createdAt: 1,
    updatedAt: 1
  }
]

const threads: Thread[] = [
  {
    id: 'th-now',
    projectId: 'p1',
    title: 'Current Chat',
    workspaceMode: 'local',
    worktrees: [],
    pinned: false,
    status: 'idle',
    createdAt: 1,
    updatedAt: 1
  },
  {
    id: 'th-refactor',
    projectId: 'p1',
    title: 'Refactor Git',
    workspaceMode: 'local',
    worktrees: [],
    pinned: false,
    status: 'idle',
    createdAt: 1,
    updatedAt: 1
  },
  {
    id: 'th-dm-fe',
    projectId: 'p1',
    directAgentId: 'ag-fe',
    title: 'Frontend',
    workspaceMode: 'local',
    worktrees: [],
    pinned: false,
    status: 'idle',
    createdAt: 1,
    updatedAt: 1
  }
]

describe('diff-selection-routing', () => {
  it('ranks multi-agent authors by selected line count and includes current thread fallback', () => {
    const hunk = parseUnifiedPatch(samplePatch)[0]!
    const attrs: GitDiffLineAttribution[] = [
      {
        authorKind: 'agent',
        agentId: 'ag-be',
        agentName: 'Backend',
        threadId: 'th-refactor',
        threadTitle: 'Refactor Git',
        isDirectThread: false,
        messageId: 'm-be',
        side: 'new',
        startLine: 11,
        endLine: 12,
        updatedAt: 200
      },
      {
        authorKind: 'agent',
        agentId: 'ag-fe',
        agentName: 'Frontend',
        threadId: 'th-dm-fe',
        threadTitle: 'Frontend',
        isDirectThread: true,
        messageId: 'm-fe',
        side: 'new',
        startLine: 13,
        endLine: 13,
        updatedAt: 300
      }
    ]

    expect(resolveHunkPrimaryAttribution(hunk, attrs)?.agentName).toBe('Backend')

    const selection = { hunkIndex: 0, side: 'inline' as const, startIdx: 1, endIdx: 4 }
    const selectedLines = extractSelectedLines(hunk, selection)
    const options = resolveDiffRoutingOptions({
      selectedLines,
      lineAttributions: attrs,
      threads,
      agents,
      currentThreadId: 'th-now',
      managerAgentId: 'ag-lead'
    })

    expect(options[0]).toMatchObject({
      threadId: 'th-refactor',
      agentId: 'ag-be',
      linesMatched: 2,
      isAuthorMatch: true
    })
    expect(options[1]).toMatchObject({
      threadId: 'th-dm-fe',
      agentId: 'ag-fe',
      isDirectThread: true,
      linesMatched: 1,
      isAuthorMatch: true
    })
    expect(options[2]).toMatchObject({
      threadId: 'th-now',
      agentId: 'ag-lead',
      isAuthorMatch: false,
      isCurrentThread: true
    })

    const quote = buildDiffQuoteFromSelection({
      repoId: 'cowoo-2',
      repoName: 'cowoo-2',
      path: 'src/demo.ts',
      section: 'unstaged',
      hunk,
      selection,
      primaryRoute: options[0]
    })
    expect(quote).toMatchObject({
      startLine: 11,
      endLine: 13,
      additions: 3,
      deletions: 1,
      authorAgentName: 'Backend',
      originThreadId: 'th-refactor'
    })
  })

  it('excludes archived threads from writable diff routing targets', () => {
    const hunk = parseUnifiedPatch(samplePatch)[0]!
    const archivedThread: Thread = {
      id: 'th-archived',
      projectId: 'p1',
      title: 'Archived Chat',
      workspaceMode: 'local',
      worktrees: [],
      pinned: false,
      status: 'archived',
      archivedAt: 1000,
      createdAt: 1,
      updatedAt: 1
    }
    const attrs: GitDiffLineAttribution[] = [
      {
        authorKind: 'agent',
        agentId: 'ag-be',
        agentName: 'Backend',
        threadId: 'th-archived',
        threadTitle: 'Archived Chat',
        isDirectThread: false,
        messageId: 'm-be',
        side: 'new',
        startLine: 11,
        endLine: 12,
        updatedAt: 200
      }
    ]
    const selectedLines = extractSelectedLines(hunk, {
      hunkIndex: 0,
      side: 'inline',
      startIdx: 1,
      endIdx: 4
    })
    const options = resolveDiffRoutingOptions({
      selectedLines,
      lineAttributions: attrs,
      threads: [archivedThread],
      agents,
      currentThreadId: 'th-archived',
      managerAgentId: 'ag-lead'
    })
    expect(options).toEqual([])
  })
})
