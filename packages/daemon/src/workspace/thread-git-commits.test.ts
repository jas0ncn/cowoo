import type { Project, Thread } from '@cowoo/shared'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { formatDiffReferencesPromptContext } from '../coordinator/turns/thread-turn-input.js'
import {
  collectThreadGitCommitDetail,
  collectThreadGitCommitFileDiff,
  collectThreadGitCommits,
  collectThreadGitRepoActivity
} from './thread-git-commits.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Cowoo Tester',
      GIT_AUTHOR_EMAIL: 'tester@cowoo.local',
      GIT_COMMITTER_NAME: 'Cowoo Tester',
      GIT_COMMITTER_EMAIL: 'tester@cowoo.local'
    }
  }).trim()
}

function makeProjectAndThread(
  repoPath: string,
  repoName = 'demo-repo',
  localWorkspaceSubpath?: string
): { project: Project; thread: Thread } {
  const project: Project = {
    id: 'p1',
    name: 'Test Project',
    repos: [{ name: repoName, path: repoPath, isGit: true }],
    createdAt: 1,
    updatedAt: 1
  }
  const thread: Thread = {
    id: 't1',
    projectId: 'p1',
    title: 'Test Thread',
    workspaceMode: 'local',
    worktrees: [],
    status: 'idle',
    createdAt: 1,
    updatedAt: 1,
    ...(localWorkspaceSubpath ? { localWorkspaceSubpath } : {})
  }
  return { project, thread }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('thread-git-commits', () => {
  it('handles unborn repositories with zero commits gracefully', async () => {
    const dir = makeTempDir('cowoo-unborn-')
    git(dir, ['init', '-b', 'main'])
    const { project, thread } = makeProjectAndThread(dir)

    const summary = await collectThreadGitRepoActivity(project, thread)
    expect(summary.repos[0]?.lastCommitSha).toBeNull()

    const list = await collectThreadGitCommits(project, thread, { repoId: 'demo-repo' })
    expect(list.commits).toEqual([])
    expect(list.aheadCount).toBe(0)
    expect(list.hasMore).toBe(false)
  })

  it('supports root commits, merge commits, ahead fallback without upstream, pagination, search, deleted files, and security checks', async () => {
    const dir = makeTempDir('cowoo-commits-')
    git(dir, ['init', '-b', 'main'])
    writeFileSync(join(dir, 'README.md'), 'hello\n')
    git(dir, ['add', '.'])
    git(dir, ['commit', '-m', 'chore: initial root commit'])
    const rootSha = git(dir, ['rev-parse', 'HEAD'])

    // Branch + merge commit on main
    git(dir, ['checkout', '-b', 'feature/a'])
    writeFileSync(join(dir, 'temp.txt'), 'to be deleted\n')
    git(dir, ['add', '.'])
    git(dir, ['commit', '-m', 'feat: add temp file'])
    git(dir, ['checkout', 'main'])
    writeFileSync(join(dir, 'main.txt'), 'main line\n')
    git(dir, ['add', '.'])
    git(dir, ['commit', '-m', 'feat: update main'])
    git(dir, ['merge', '--no-ff', 'feature/a', '-m', 'merge: bring feature/a'])
    const mergeSha = git(dir, ['rev-parse', 'HEAD'])

    // Unpushed worktree-style branch ahead of local main without upstream
    git(dir, ['checkout', '-b', 'cowoo/feat/review'])
    rmSync(join(dir, 'temp.txt'))
    writeFileSync(join(dir, 'README.md'), 'hello\nworld\n')
    git(dir, ['add', '-A'])
    git(dir, ['commit', '-m', 'fix: remove temp and update readme'])
    const tipSha = git(dir, ['rev-parse', 'HEAD'])

    const { project, thread } = makeProjectAndThread(dir)

    // Summary activity
    const activity = await collectThreadGitRepoActivity(project, thread)
    expect(activity.repos[0]?.lastCommitSha).toBe(tipSha)

    // Pagination + ahead fallback
    const page1 = await collectThreadGitCommits(project, thread, { repoId: 'demo-repo', limit: 2 })
    expect(page1.aheadCount).toBe(1)
    expect(page1.commits).toHaveLength(2)
    expect(page1.commits[0]?.sha).toBe(tipSha)
    expect(page1.commits[0]?.isAhead).toBe(true)
    expect(page1.commits[1]?.sha).toBe(mergeSha)
    expect(page1.commits[1]?.isMerge).toBe(true)
    expect(page1.commits[1]?.isAhead).toBe(false)
    expect(page1.commits[1]?.filesChanged).toBe(1)
    expect(page1.commits[1]?.additions).toBe(1)
    expect(page1.commits[1]?.deletions).toBe(0)
    expect(page1.hasMore).toBe(true)

    // Search
    const search = await collectThreadGitCommits(project, thread, {
      repoId: 'demo-repo',
      q: 'initial root'
    })
    expect(search.commits.map((c) => c.sha)).toEqual([rootSha])

    // Root commit detail (--root)
    const rootDetail = await collectThreadGitCommitDetail(project, thread, {
      repoId: 'demo-repo',
      sha: rootSha
    })
    expect(rootDetail.files.map((f) => f.path)).toEqual(['README.md'])
    expect(rootDetail.files[0]?.status).toBe('added')

    // Merge commit detail must diff strictly against first parent (^1), excluding first-parent-only files
    const mergeDetail = await collectThreadGitCommitDetail(project, thread, {
      repoId: 'demo-repo',
      sha: mergeSha
    })
    expect(mergeDetail.files.map((f) => f.path)).toEqual(['temp.txt'])
    expect(mergeDetail.files.map((f) => f.path)).not.toContain('main.txt')
    expect(mergeDetail.totalFiles).toBe(1)
    expect(mergeDetail.totalAdditions).toBe(1)
    expect(mergeDetail.totalDeletions).toBe(0)

    const mergeFirstParentSideDiff = await collectThreadGitCommitFileDiff(project, thread, {
      repoId: 'demo-repo',
      sha: mergeSha,
      path: 'main.txt'
    })
    expect(mergeFirstParentSideDiff.patch).toBe('')

    const mergeIncomingFileDiff = await collectThreadGitCommitFileDiff(project, thread, {
      repoId: 'demo-repo',
      sha: mergeSha,
      path: 'temp.txt'
    })
    expect(mergeIncomingFileDiff.status).toBe('added')
    expect(mergeIncomingFileDiff.patch).toContain('+to be deleted')

    // Deleted file diff reports currentFileExists = false
    const deletedDiff = await collectThreadGitCommitFileDiff(project, thread, {
      repoId: 'demo-repo',
      sha: tipSha,
      path: 'temp.txt'
    })
    expect(deletedDiff.status).toBe('deleted')
    expect(deletedDiff.currentFileExists).toBe(false)
    expect(deletedDiff.patch).toContain('-to be deleted')

    // Invalid SHA flag injection & path traversal rejected
    await expect(
      collectThreadGitCommitDetail(project, thread, { repoId: 'demo-repo', sha: '--help' })
    ).rejects.toThrow(/Invalid commit SHA/)
    await expect(
      collectThreadGitCommitFileDiff(project, thread, {
        repoId: 'demo-repo',
        sha: tipSha,
        path: '../outside.txt'
      })
    ).rejects.toThrow(/escapes repository boundary/)
  })

  it('scopes commits and diffs to localWorkspaceSubpath when set', async () => {
    const dir = makeTempDir('cowoo-subpath-')
    git(dir, ['init', '-b', 'main'])
    mkdirSync(join(dir, 'packages/app'), { recursive: true })
    writeFileSync(join(dir, 'root.txt'), 'root\n')
    writeFileSync(join(dir, 'packages/app/index.ts'), 'export const v = 1\n')
    git(dir, ['add', '.'])
    git(dir, ['commit', '-m', 'feat: initial'])
    writeFileSync(join(dir, 'root.txt'), 'root v2\n')
    git(dir, ['add', '.'])
    git(dir, ['commit', '-m', 'chore: root only'])
    const rootOnlySha = git(dir, ['rev-parse', 'HEAD'])

    const { project, thread } = makeProjectAndThread(dir, 'mono', 'packages/app')
    const commits = await collectThreadGitCommits(project, thread, { repoId: 'app' })
    expect(commits.commits).toHaveLength(1)
    expect(commits.commits[0]?.subject).toBe('feat: initial')

    await expect(
      collectThreadGitCommitFileDiff(project, thread, {
        repoId: 'app',
        sha: rootOnlySha,
        path: 'root.txt'
      })
    ).rejects.toThrow(/outside thread workspace scope/)
  })

  it('formats commit-scoped and commit-line diff references in prompt context', () => {
    const text = formatDiffReferencesPromptContext([
      {
        id: '1',
        scope: 'commit',
        repoId: 'cowoo',
        repoName: 'cowoo',
        path: 'src/a.ts',
        section: 'staged',
        side: 'new',
        startLine: 1,
        endLine: 1,
        additions: 12,
        deletions: 3,
        fileCount: 2,
        filePaths: ['src/a.ts', 'src/b.ts'],
        commitSha: 'a3f91c2deadbeef',
        commitShortSha: 'a3f91c2',
        commitSubject: 'feat: commit review',
        snippet: ''
      },
      {
        id: '2',
        scope: 'line',
        repoId: 'cowoo',
        repoName: 'cowoo',
        path: 'src/a.ts',
        section: 'staged',
        side: 'new',
        startLine: 10,
        endLine: 12,
        additions: 2,
        deletions: 0,
        commitSha: 'a3f91c2deadbeef',
        commitShortSha: 'a3f91c2',
        snippet: '+const x = 1'
      }
    ])
    expect(text).toContain(
      '[commit: cowoo@a3f91c2 "feat: commit review" (2 changed files) | +12 -3]'
    )
    expect(text).toContain('- src/a.ts')
    expect(text).toContain('[cowoo@a3f91c2/src/a.ts L10-L12 | commit]')
  })
})
