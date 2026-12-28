import { describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage })
})

import { toolTabId } from '@/state/workspace-tool-tabs'
import {
  buildCommitFileQuote,
  buildCommitSelectionQuotes,
  buildCommitWholeQuote
} from './commit-quote-builder'

const SAMPLE_COMMIT = {
  sha: '1234567890abcdef1234567890abcdef12345678',
  shortSha: '1234567',
  subject: 'feat(git): add commit history review'
}

const SAMPLE_FILES = [
  {
    path: 'src/app.ts',
    oldPath: null,
    status: 'modified' as const,
    additions: 12,
    deletions: 4,
    isBinary: false
  },
  {
    path: 'src/utils.ts',
    oldPath: null,
    status: 'added' as const,
    additions: 30,
    deletions: 0,
    isBinary: false
  }
]

describe('commit-quote-builder and commit tab identity', () => {
  it('builds a whole-commit quote with commit provenance and aggregated stats', () => {
    const quote = buildCommitWholeQuote({
      repoId: 'repo-1',
      repoName: 'cowoo',
      commit: SAMPLE_COMMIT,
      files: SAMPLE_FILES
    })
    expect(quote.scope).toBe('commit')
    expect(quote.label).toBe('cowoo@1234567')
    expect(quote.commitSha).toBe(SAMPLE_COMMIT.sha)
    expect(quote.commitShortSha).toBe('1234567')
    expect(quote.commitSubject).toBe(SAMPLE_COMMIT.subject)
    expect(quote.fileCount).toBe(2)
    expect(quote.additions).toBe(42)
    expect(quote.deletions).toBe(4)
    expect(quote.filePaths).toEqual(['src/app.ts', 'src/utils.ts'])
  })

  it('builds a single-file quote for single selection and whole-commit quote for multi-selection', () => {
    const single = buildCommitSelectionQuotes({
      repoId: 'repo-1',
      repoName: 'cowoo',
      commit: SAMPLE_COMMIT,
      files: [SAMPLE_FILES[0]!]
    })
    expect(single).toHaveLength(1)
    expect(single[0]?.scope).toBe('file')
    expect(single[0]?.path).toBe('src/app.ts')
    expect(single[0]?.commitSha).toBe(SAMPLE_COMMIT.sha)

    const multi = buildCommitSelectionQuotes({
      repoId: 'repo-1',
      repoName: 'cowoo',
      commit: SAMPLE_COMMIT,
      files: SAMPLE_FILES
    })
    expect(multi).toHaveLength(1)
    expect(multi[0]?.scope).toBe('commit')
    expect(multi[0]?.fileCount).toBe(2)
  })

  it('builds commit file quote preserving patch and commitShortSha', () => {
    const quote = buildCommitFileQuote({
      repoId: 'repo-1',
      repoName: 'cowoo',
      commitSha: SAMPLE_COMMIT.sha,
      commitShortSha: SAMPLE_COMMIT.shortSha,
      commitSubject: SAMPLE_COMMIT.subject,
      file: SAMPLE_FILES[0]!,
      patch: '@@ -1,2 +1,3 @@\n+added'
    })
    expect(quote.scope).toBe('file')
    expect(quote.commitShortSha).toBe('1234567')
    expect(quote.snippet).toContain('+added')
  })

  it('keeps working-tree diff tab IDs distinct from commit diff tab IDs for the same path', () => {
    const workingId = toolTabId({
      kind: 'git-diff',
      projectId: 'project-1',
      threadId: 'thread-1',
      repoId: 'repo-1',
      repoName: 'cowoo',
      path: 'src/app.ts',
      section: 'unstaged'
    })
    const commitId = toolTabId({
      kind: 'git-diff',
      projectId: 'project-1',
      threadId: 'thread-1',
      repoId: 'repo-1',
      repoName: 'cowoo',
      path: 'src/app.ts',
      section: 'staged',
      commitSha: SAMPLE_COMMIT.sha,
      commitShortSha: SAMPLE_COMMIT.shortSha
    })
    const otherCommitId = toolTabId({
      kind: 'git-diff',
      projectId: 'project-1',
      threadId: 'thread-1',
      repoId: 'repo-1',
      repoName: 'cowoo',
      path: 'src/app.ts',
      section: 'staged',
      commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
      commitShortSha: 'abcdef1'
    })
    expect(workingId).not.toBe(commitId)
    expect(commitId).not.toBe(otherCommitId)
    expect(commitId).toContain(SAMPLE_COMMIT.sha)
  })
})
