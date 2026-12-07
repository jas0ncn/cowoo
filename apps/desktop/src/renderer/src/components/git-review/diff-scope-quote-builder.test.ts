import type { Agent, GitStatusFile, RepoGitStatus, Thread } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import {
  buildFileDiffQuote,
  buildGroupDiffQuote,
  buildMultiFileQuotes,
  resolveFilesRoutingOptions
} from './diff-scope-quote-builder'

const AGENT_A: Agent = {
  id: 'agent-a',
  scope: 'project',
  projectId: 'proj-1',
  name: 'Friday',
  scopeSummary: '',
  archivedAt: null,
  engine: 'claude',
  transport: 'claude-sdk',
  model: null,
  config: {},
  createdAt: 1,
  updatedAt: 1
}

const AGENT_B: Agent = {
  id: 'agent-b',
  scope: 'project',
  projectId: 'proj-1',
  name: 'Lead',
  scopeSummary: '',
  archivedAt: null,
  engine: 'codex',
  transport: 'codex-app-server',
  model: null,
  config: {},
  createdAt: 1,
  updatedAt: 1
}

const THREAD_GROUP: Thread = {
  id: 'thread-group',
  projectId: 'proj-1',
  title: 'Feature Sprint',
  pinned: false,
  status: 'idle',
  workspaceMode: 'local',
  worktrees: [],
  createdAt: 1,
  updatedAt: 1
}

const THREAD_DIRECT_A: Thread = {
  id: 'thread-dm-a',
  projectId: 'proj-1',
  title: 'Friday',
  directAgentId: 'agent-a',
  pinned: false,
  status: 'idle',
  workspaceMode: 'local',
  worktrees: [],
  createdAt: 1,
  updatedAt: 1
}

function makeRepo(id: string, name: string, unstaged: GitStatusFile[]): RepoGitStatus {
  return {
    repoId: id,
    repoName: name,
    repoPath: `/tmp/${name}`,
    workspacePrefix: name,
    branch: 'main',
    ahead: 0,
    behind: 0,
    staged: [],
    unstaged
  }
}

describe('diff-scope-quote-builder', () => {
  it('builds a whole-file quote with scope=file and truncated patch', () => {
    const quote = buildFileDiffQuote({
      repoId: 'r1',
      repoName: 'web',
      path: 'src/constants.ts',
      section: 'unstaged',
      additions: 7,
      deletions: 0,
      patch: '+export const A = 1;\n'
    })
    expect(quote.scope).toBe('file')
    expect(quote.label).toBe('constants.ts')
    expect(quote.additions).toBe(7)
    expect(quote.snippet).toContain('+export const A = 1;')
  })

  it('aggregates repo/folder/agent scope into a single compact reference', () => {
    const f1: GitStatusFile = {
      path: 'src/a.ts',
      status: 'modified',
      section: 'unstaged',
      additions: 10,
      deletions: 2
    }
    const f2: GitStatusFile = {
      path: 'src/b.ts',
      status: 'untracked',
      section: 'unstaged',
      additions: 5,
      deletions: 0
    }
    const repo = makeRepo('r1', 'ccweb', [f1, f2])
    const quote = buildGroupDiffQuote({
      scope: 'repo',
      label: 'ccweb',
      files: [
        { repo, file: f1 },
        { repo, file: f2 }
      ]
    })
    expect(quote?.scope).toBe('repo')
    expect(quote?.fileCount).toBe(2)
    expect(quote?.filePaths).toEqual(['src/a.ts', 'src/b.ts'])
    expect(quote?.additions).toBe(15)
    expect(quote?.deletions).toBe(2)
  })

  it('returns individual file quotes for multi-selected files instead of collapsing into a repo chip', async () => {
    const files: GitStatusFile[] = Array.from({ length: 6 }, (_, i) => ({
      path: `src/f${i}.ts`,
      status: 'modified',
      section: 'unstaged',
      additions: 2,
      deletions: 1
    }))
    const repo = makeRepo('r1', 'ccweb', files)
    const quotes = await buildMultiFileQuotes({
      daemon: null,
      threadId: 'thread-group',
      files: files.map((file) => ({ repo, file }))
    })
    expect(quotes).toHaveLength(6)
    expect(quotes.every((q) => q.scope === 'file')).toBe(true)
    expect(quotes.map((q) => q.label)).toEqual([
      'f0.ts',
      'f1.ts',
      'f2.ts',
      'f3.ts',
      'f4.ts',
      'f5.ts'
    ])
  })

  it('routes multi-file attribution to origin thread or direct chat when origin thread was deleted', () => {
    const fileA: GitStatusFile = {
      path: 'src/a.ts',
      status: 'modified',
      section: 'unstaged',
      additions: 4,
      deletions: 0,
      attributions: [
        {
          authorKind: 'agent',
          agentId: 'agent-a',
          agentName: 'Friday',
          threadId: 'deleted-thread-id',
          threadTitle: null,
          isDirectThread: false,
          messageId: null,
          linesChanged: 4,
          updatedAt: 10
        }
      ]
    }
    const repo = makeRepo('r1', 'ccweb', [fileA])
    const options = resolveFilesRoutingOptions({
      files: [{ repo, file: fileA }],
      threads: [THREAD_GROUP, THREAD_DIRECT_A],
      agents: [AGENT_A, AGENT_B],
      currentThreadId: THREAD_GROUP.id,
      managerAgentId: AGENT_B.id
    })
    expect(options[0]?.agentId).toBe('agent-a')
    expect(options[0]?.threadId).toBe(THREAD_DIRECT_A.id)
    expect(options[0]?.isDirectThread).toBe(true)
  })
})
