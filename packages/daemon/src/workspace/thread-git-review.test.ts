import type { Project, Thread } from '@cowoo/shared'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectThreadGitFileDiff,
  collectThreadGitStatus,
  commitThreadGitRepo,
  discardThreadGitFiles,
  stageThreadGitFiles,
  unstageThreadGitFiles
} from './thread-git-review.js'

const tempDirs: string[] = []

function initRepo(dir: string): void {
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.email', 'test@cowoo.local'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.name', 'Cowoo Test'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir, stdio: 'ignore' })
  writeFileSync(join(dir, 'app.ts'), 'export const v = 1\n', 'utf8')
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' })
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('thread-git-review', () => {
  it('aggregates multiple local nested repos, separates staged/unstaged, and supports review actions', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-review-'))
    tempDirs.push(root)

    const apiPath = join(root, 'services', 'api')
    const webPath = join(root, 'web')
    initRepo(apiPath)
    initRepo(webPath)

    const project: Project = {
      id: 'proj-review',
      name: 'Workspace',
      repos: [{ name: 'workspace', path: root, isGit: false }],
      defaultWorkspaceMode: 'local',
      createdAt: 1,
      updatedAt: 1
    }
    const thread: Thread = {
      id: 'thread-review',
      projectId: project.id,
      title: 'Review',
      workspaceMode: 'local',
      worktrees: [],
      pinned: false,
      status: 'idle',
      createdAt: 1,
      updatedAt: 1
    }

    // Create dual staged + unstaged edits (MM) in api, plus an untracked file in web.
    writeFileSync(join(apiPath, 'app.ts'), 'export const v = 2\n', 'utf8')
    execFileSync('git', ['add', 'app.ts'], { cwd: apiPath, stdio: 'ignore' })
    writeFileSync(join(apiPath, 'app.ts'), 'export const v = 3\n', 'utf8')
    writeFileSync(join(webPath, 'new-file.ts'), 'export const added = true\n', 'utf8')

    const status = await collectThreadGitStatus(project, thread)
    expect(status.repos.map((r) => r.repoName)).toEqual(['services/api', 'web'])
    expect(status.totalStaged).toBe(1)
    expect(status.totalUnstaged).toBe(2)

    const apiRepo = status.repos[0]!
    const webRepo = status.repos[1]!
    expect(apiRepo.staged[0]?.path).toBe('app.ts')
    expect(apiRepo.unstaged[0]?.path).toBe('app.ts')

    // On-demand single file diff separates HEAD->Index (staged) vs Index->Worktree (unstaged).
    const stagedDiff = await collectThreadGitFileDiff(project, thread, {
      repoId: apiRepo.repoId,
      path: 'app.ts',
      section: 'staged'
    })
    expect(stagedDiff.patch).toContain('+export const v = 2')
    expect(stagedDiff.workspaceFilePath).toBe('workspace/services/api/app.ts')

    const unstagedDiff = await collectThreadGitFileDiff(project, thread, {
      repoId: apiRepo.repoId,
      path: 'app.ts',
      section: 'unstaged'
    })
    expect(unstagedDiff.patch).toContain('-export const v = 2')
    expect(unstagedDiff.patch).toContain('+export const v = 3')

    const untrackedDiff = await collectThreadGitFileDiff(project, thread, {
      repoId: webRepo.repoId,
      path: 'new-file.ts',
      section: 'unstaged'
    })
    expect(untrackedDiff.status).toBe('untracked')
    expect(untrackedDiff.patch).toContain('+export const added = true')

    // Reject path traversal outside repo root.
    await expect(
      collectThreadGitFileDiff(project, thread, {
        repoId: apiRepo.repoId,
        path: '../../etc/passwd',
        section: 'unstaged'
      })
    ).rejects.toThrow(/escapes repository boundary/i)

    // Discard unstaged change in api (reverts working tree back to staged v=2).
    const afterDiscard = await discardThreadGitFiles(project, thread, {
      repoId: apiRepo.repoId,
      paths: ['app.ts']
    })
    expect(afterDiscard.repos[0]?.unstaged).toHaveLength(0)
    expect(readFileSync(join(apiPath, 'app.ts'), 'utf8')).toContain('v = 2')

    // Commit staged change in api.
    const committed = await commitThreadGitRepo(project, thread, {
      repoId: apiRepo.repoId,
      message: 'feat: bump version to 2'
    })
    expect(committed.commitHash.length).toBeGreaterThanOrEqual(4)
    expect(committed.status.repos[0]?.staged).toHaveLength(0)

    // Stage and unstage untracked file in web.
    const stagedWeb = await stageThreadGitFiles(project, thread, {
      repoId: webRepo.repoId,
      paths: ['new-file.ts']
    })
    expect(stagedWeb.repos[1]?.staged).toHaveLength(1)

    const unstagedWeb = await unstageThreadGitFiles(project, thread, {
      repoId: webRepo.repoId,
      paths: ['new-file.ts']
    })
    expect(unstagedWeb.repos[1]?.staged).toHaveLength(0)
    expect(unstagedWeb.repos[1]?.unstaged).toHaveLength(1)
  })

  it('uses literal pathspecs so wildcard filenames never widen stage, unstage, or discard', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-literal-pathspec-'))
    tempDirs.push(root)
    const repoPath = join(root, 'repo')
    initRepo(repoPath)

    const wildcardPath = '[ab].txt'
    writeFileSync(join(repoPath, wildcardPath), 'wild-v1\n', 'utf8')
    writeFileSync(join(repoPath, 'a.txt'), 'a-v1\n', 'utf8')
    writeFileSync(join(repoPath, 'b.txt'), 'b-v1\n', 'utf8')
    execFileSync('git', ['--literal-pathspecs', 'add', '--', wildcardPath, 'a.txt', 'b.txt'], {
      cwd: repoPath,
      stdio: 'ignore'
    })
    execFileSync('git', ['commit', '-m', 'add literal wildcard file'], {
      cwd: repoPath,
      stdio: 'ignore'
    })

    const project: Project = {
      id: 'proj-wild',
      name: 'Wild',
      repos: [{ name: 'repo', path: repoPath, isGit: true }],
      defaultWorkspaceMode: 'local',
      createdAt: 1,
      updatedAt: 1
    }
    const thread: Thread = {
      id: 'thread-wild',
      projectId: project.id,
      title: 'Wild',
      workspaceMode: 'local',
      worktrees: [],
      pinned: false,
      status: 'idle',
      createdAt: 1,
      updatedAt: 1
    }

    writeFileSync(join(repoPath, wildcardPath), 'wild-v2\n', 'utf8')
    writeFileSync(join(repoPath, 'a.txt'), 'a-v2\n', 'utf8')
    writeFileSync(join(repoPath, 'b.txt'), 'b-v2\n', 'utf8')

    const staged = await stageThreadGitFiles(project, thread, {
      repoId: 'repo',
      paths: [wildcardPath]
    })
    expect(staged.repos[0]?.staged.map((f) => f.path)).toEqual([wildcardPath])
    expect(staged.repos[0]?.unstaged.map((f) => f.path).toSorted()).toEqual(['a.txt', 'b.txt'])

    const unstaged = await unstageThreadGitFiles(project, thread, {
      repoId: 'repo',
      paths: [wildcardPath]
    })
    expect(unstaged.repos[0]?.staged).toHaveLength(0)
    expect(unstaged.repos[0]?.unstaged.map((f) => f.path).toSorted()).toEqual([
      wildcardPath,
      'a.txt',
      'b.txt'
    ])

    // Pathspec magic like `:(glob)*.txt` must also be treated literally and never widen to a.txt/b.txt.
    await expect(
      stageThreadGitFiles(project, thread, { repoId: 'repo', paths: [':(glob)*.txt'] })
    ).rejects.toThrow()
    expect((await collectThreadGitStatus(project, thread)).totalStaged).toBe(0)

    await discardThreadGitFiles(project, thread, { repoId: 'repo', paths: [wildcardPath] })
    expect(readFileSync(join(repoPath, wildcardPath), 'utf8')).toBe('wild-v1\n')
    expect(readFileSync(join(repoPath, 'a.txt'), 'utf8')).toBe('a-v2\n')
    expect(readFileSync(join(repoPath, 'b.txt'), 'utf8')).toBe('b-v2\n')
  })

  it('never follows untracked symlinks outside the repository during diff preview', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-symlink-diff-'))
    tempDirs.push(root)
    const outsideSecret = join(root, 'outside-sentinel.txt')
    writeFileSync(outsideSecret, 'OUTSIDE_SECRET_CONTENT\n', 'utf8')

    const repoPath = join(root, 'repo')
    initRepo(repoPath)
    symlinkSync(outsideSecret, join(repoPath, 'link.txt'))

    const project: Project = {
      id: 'proj-sym',
      name: 'Sym',
      repos: [{ name: 'repo', path: repoPath, isGit: true }],
      defaultWorkspaceMode: 'local',
      createdAt: 1,
      updatedAt: 1
    }
    const thread: Thread = {
      id: 'thread-sym',
      projectId: project.id,
      title: 'Sym',
      workspaceMode: 'local',
      worktrees: [],
      pinned: false,
      status: 'idle',
      createdAt: 1,
      updatedAt: 1
    }

    const diff = await collectThreadGitFileDiff(project, thread, {
      repoId: 'repo',
      path: 'link.txt',
      section: 'unstaged'
    })
    expect(diff.patch).not.toContain('OUTSIDE_SECRET_CONTENT')
    expect(diff.patch).toContain(`+${outsideSecret}`)
  })

  it('pre-validates all discard paths before mutating any file on disk', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-atomic-discard-'))
    tempDirs.push(root)
    const repoPath = join(root, 'repo')
    initRepo(repoPath)
    writeFileSync(join(repoPath, 'new.txt'), 'keep-me\n', 'utf8')

    const project: Project = {
      id: 'proj-atomic',
      name: 'Atomic',
      repos: [{ name: 'repo', path: repoPath, isGit: true }],
      defaultWorkspaceMode: 'local',
      createdAt: 1,
      updatedAt: 1
    }
    const thread: Thread = {
      id: 'thread-atomic',
      projectId: project.id,
      title: 'Atomic',
      workspaceMode: 'local',
      worktrees: [],
      pinned: false,
      status: 'idle',
      createdAt: 1,
      updatedAt: 1
    }

    await expect(
      discardThreadGitFiles(project, thread, {
        repoId: 'repo',
        paths: ['new.txt', '../../outside']
      })
    ).rejects.toThrow(/escapes repository boundary/i)

    expect(existsSync(join(repoPath, 'new.txt'))).toBe(true)
    expect(readFileSync(join(repoPath, 'new.txt'), 'utf8')).toBe('keep-me\n')
  })

  it('unstages both destination and original path when unstaging a renamed file', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-rename-unstage-'))
    tempDirs.push(root)
    const repoPath = join(root, 'repo')
    initRepo(repoPath)
    writeFileSync(join(repoPath, 'old.txt'), 'renamed-body\n', 'utf8')
    execFileSync('git', ['add', 'old.txt'], { cwd: repoPath, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'add old.txt'], { cwd: repoPath, stdio: 'ignore' })
    execFileSync('git', ['mv', 'old.txt', 'new.txt'], { cwd: repoPath, stdio: 'ignore' })

    const project: Project = {
      id: 'proj-rename',
      name: 'Rename',
      repos: [{ name: 'repo', path: repoPath, isGit: true }],
      defaultWorkspaceMode: 'local',
      createdAt: 1,
      updatedAt: 1
    }
    const thread: Thread = {
      id: 'thread-rename',
      projectId: project.id,
      title: 'Rename',
      workspaceMode: 'local',
      worktrees: [],
      pinned: false,
      status: 'idle',
      createdAt: 1,
      updatedAt: 1
    }

    const before = await collectThreadGitStatus(project, thread)
    expect(before.repos[0]?.staged[0]).toMatchObject({
      path: 'new.txt',
      originalPath: 'old.txt',
      status: 'renamed'
    })

    const after = await unstageThreadGitFiles(project, thread, {
      repoId: 'repo',
      paths: ['new.txt']
    })
    expect(after.repos[0]?.staged).toHaveLength(0)
    expect(after.repos[0]?.unstaged.map((f) => f.path).toSorted()).toEqual(['new.txt', 'old.txt'])
  })
})
