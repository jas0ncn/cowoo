import type { RepoGitStatus, ThreadGitCommitsResponse } from '@cowoo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockState = vi.hoisted(() => ({
  selectedRepoByThread: {} as Record<string, string | null>,
  commitsByKey: {} as Record<string, ThreadGitCommitsResponse>,
  commitsLoadingByKey: {} as Record<string, boolean>,
  commitsErrorByKey: {} as Record<string, string | null>,
  activityByThread: {},
  activityLoadingByThread: {},
  detailByKey: {},
  detailLoadingByKey: {},
  detailErrorByKey: {},
  setSelectedRepo: vi.fn(),
  fetchRepoActivity: vi.fn(),
  fetchCommits: vi.fn(),
  fetchCommitDetail: vi.fn(),
  invalidateThread: vi.fn()
}))

vi.hoisted(() => {
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage })
})

vi.mock('@/state/git-commits-store', () => ({
  commitsQueryKey: (threadId: string, repoId: string, q: string) =>
    `${threadId}:${repoId}:${q.trim().toLowerCase()}`,
  commitDetailKey: (threadId: string, repoId: string, sha: string) =>
    `${threadId}:${repoId}:${sha}`,
  useGitCommitsStore: Object.assign(
    <T>(selector: (state: typeof mockState) => T) => selector(mockState),
    { getState: () => mockState }
  )
}))

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({
    t: (_key: string, opts?: string | { defaultValue?: string; count?: number }) => {
      if (typeof opts === 'string') return opts
      const base = opts?.defaultValue ?? _key
      return opts?.count !== undefined ? base.replace('{{count}}', String(opts.count)) : base
    },
    i18n: { language: 'en' }
  })
}))

import { commitsQueryKey } from '@/state/git-commits-store'
import { GitHistoryPanel } from './GitHistoryPanel'

function makeRepo(repoId: string, repoName: string, branch: string): RepoGitStatus {
  return {
    repoId,
    repoName,
    repoPath: `/tmp/${repoName}`,
    workspacePrefix: repoName,
    branch,
    ahead: 0,
    behind: 0,
    staged: [],
    unstaged: []
  }
}

describe('GitHistoryPanel branch header bar', () => {
  beforeEach(() => {
    mockState.selectedRepoByThread = {}
    mockState.commitsByKey = {}
    mockState.commitsLoadingByKey = {}
    mockState.commitsErrorByKey = {}
  })

  it('shows repo name and current branch in single-repo mode, preferring commitsResponse.branch', () => {
    const repo = makeRepo('feed', 'capcut_feed_template_faas', 'master')
    const key = commitsQueryKey('th-1', 'feed', '')
    mockState.commitsByKey[key] = {
      threadId: 'th-1',
      repoId: 'feed',
      repoName: 'capcut_feed_template_faas',
      branch: 'cowoo/demo/single-ahead',
      aheadCount: 1,
      commits: [],
      hasMore: false,
      nextCursor: null
    }

    const html = renderToStaticMarkup(
      createElement(GitHistoryPanel, {
        projectId: 'p1',
        threadId: 'th-1',
        repos: [repo],
        treeMode: true,
        pinned: false,
        searchOpen: false,
        refreshSeq: 0,
        onSubViewChange: () => {},
        onDismiss: () => {}
      })
    )

    expect(html).toContain('data-git-history-branch-bar')
    expect(html).toContain('capcut_feed_template_faas')
    expect(html).toContain('data-git-history-branch')
    expect(html).toContain('cowoo/demo/single-ahead')
    expect(html).toContain('title="cowoo/demo/single-ahead"')
    expect(html).not.toContain('data-switch-history-repo')
  })

  it('shows switch-repo button, repo name, and branch name together in multi-repo mode', () => {
    const repos = [
      makeRepo('feed', 'capcut_feed_template_faas', 'cowoo/demo/multi-4repos'),
      makeRepo('rpc', 'everphoto.capcut.rpc_business', 'master')
    ]
    mockState.selectedRepoByThread['th-2'] = 'feed'

    const html = renderToStaticMarkup(
      createElement(GitHistoryPanel, {
        projectId: 'p2',
        threadId: 'th-2',
        repos,
        treeMode: true,
        pinned: false,
        searchOpen: false,
        refreshSeq: 0,
        onSubViewChange: () => {},
        onDismiss: () => {}
      })
    )

    expect(html).toContain('data-git-history-branch-bar')
    expect(html).toContain('data-switch-history-repo')
    expect(html).toContain('Switch repo (2)')
    expect(html).toContain('capcut_feed_template_faas')
    expect(html).toContain('data-git-history-branch')
    expect(html).toContain('cowoo/demo/multi-4repos')
    expect(html).toContain('title="cowoo/demo/multi-4repos"')
  })

  it('renders commits in a flat chronological list without branch group headers or status dots', () => {
    const repo = makeRepo('feed', 'capcut_feed_template_faas', 'cowoo/demo/single-ahead')
    const key = commitsQueryKey('th-3', 'feed', '')
    mockState.commitsByKey[key] = {
      threadId: 'th-3',
      repoId: 'feed',
      repoName: 'capcut_feed_template_faas',
      branch: 'cowoo/demo/single-ahead',
      aheadCount: 1,
      commits: [
        {
          sha: '1111111111111111111111111111111111111111',
          shortSha: '1111111',
          subject: 'feat: ahead commit',
          authorName: 'Alice',
          authorEmail: 'alice@example.com',
          authoredAt: 1_700_000_200_000,
          isAhead: true,
          isMerge: false,
          filesChanged: 1,
          additions: 5,
          deletions: 0
        },
        {
          sha: '2222222222222222222222222222222222222222',
          shortSha: '2222222',
          subject: 'chore: earlier commit',
          authorName: 'Bob',
          authorEmail: 'bob@example.com',
          authoredAt: 1_700_000_100_000,
          isAhead: false,
          isMerge: false,
          filesChanged: 2,
          additions: 3,
          deletions: 1
        }
      ],
      hasMore: false,
      nextCursor: null
    }

    const html = renderToStaticMarkup(
      createElement(GitHistoryPanel, {
        projectId: 'p1',
        threadId: 'th-3',
        repos: [repo],
        treeMode: true,
        pinned: false,
        searchOpen: false,
        refreshSeq: 0,
        onSubViewChange: () => {},
        onDismiss: () => {}
      })
    )

    expect(html.indexOf('data-commit-row="1111111"')).toBeGreaterThan(-1)
    expect(html.indexOf('data-commit-row="1111111"')).toBeLessThan(
      html.indexOf('data-commit-row="2222222"')
    )
    expect(html).not.toContain('This branch')
    expect(html).not.toContain('Earlier history')
    expect(html).not.toContain('rounded-full')
    expect(html).not.toContain('pl-3')
  })
})
