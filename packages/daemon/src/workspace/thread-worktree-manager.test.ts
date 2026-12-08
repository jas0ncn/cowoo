import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Project, Thread } from '@cowoo/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import {
  buildWorktreeBranchName,
  provisionThreadWorktrees,
  removeThreadWorktrees
} from './thread-worktree-manager.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

function initGitRepo(dir: string): void {
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['-C', dir, 'init'], { stdio: 'ignore' })
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@cowoo.dev'], { stdio: 'ignore' })
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'Cowoo Test'], { stdio: 'ignore' })
  writeFileSync(join(dir, 'README.md'), '# demo\n')
  execFileSync('git', ['-C', dir, 'add', '.'], { stdio: 'ignore' })
  execFileSync('git', ['-C', dir, 'commit', '-m', 'init'], { stdio: 'ignore' })
}

describe('thread-worktree-manager', () => {
  it('creates isolated git worktrees without mounting untouched repos and cleans up cleanly', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-wt-test-'))
    tempDirs.push(root)

    const gitRepoA = join(root, 'repo-a')
    const gitRepoB = join(root, 'repo-b')
    const plainDir = join(root, 'notes')
    initGitRepo(gitRepoA)
    initGitRepo(gitRepoB)
    mkdirSync(plainDir, { recursive: true })

    const paths = resolveCowooPaths(join(root, '.cowoo'))
    const project: Project = {
      id: 'proj-1',
      name: 'demo',
      repos: [
        { name: 'repo-a', path: gitRepoA, isGit: true },
        { name: 'repo-b', path: gitRepoB, isGit: true },
        { name: 'notes', path: plainDir, isGit: false }
      ],
      defaultWorkspaceMode: 'worktree',
      createdAt: 1,
      updatedAt: 1
    }
    const thread: Thread = {
      id: 'thread-1',
      projectId: 'proj-1',
      title: 'Fix Login Bug',
      workspaceMode: 'local',
      worktrees: [],
      pinned: false,
      status: 'idle',
      createdAt: 1,
      updatedAt: 1
    }

    await expect(buildWorktreeBranchName(' Fix Login Bug ')).resolves.toBe('cowoo/fix-login-bug')
    await expect(buildWorktreeBranchName('修复')).rejects.toThrow(/valid Git branch name/i)

    await expect(
      provisionThreadWorktrees(paths, project, thread, {
        repos: ['repo-a', 'notes'],
        branchName: 'fix-login-bug'
      })
    ).rejects.toThrow(/not a Git repository/i)
    expect(existsSync(join(paths.threadsDir, thread.id, 'workspace', 'repo-a'))).toBe(false)

    const worktrees = await provisionThreadWorktrees(paths, project, thread, {
      repos: ['repo-a'],
      branchName: 'fix-login-bug'
    })
    expect(worktrees).toHaveLength(1)
    expect(worktrees[0]?.repoName).toBe('repo-a')
    expect(worktrees[0]?.branch).toBe('cowoo/fix-login-bug')
    expect(existsSync(join(worktrees[0]!.path, 'README.md'))).toBe(true)

    const mounted = readdirSync(join(paths.threadsDir, 'thread-1', 'workspace'))
    expect(mounted).toEqual(['repo-a'])

    const isolated = { ...thread, workspaceMode: 'worktree' as const, worktrees }
    const expanded = await provisionThreadWorktrees(paths, project, isolated, {
      repos: ['repo-a', 'repo-b'],
      branchName: 'update-session-schema'
    })
    expect(expanded).toEqual([
      {
        repoName: 'repo-a',
        branch: 'cowoo/fix-login-bug',
        path: join(paths.threadsDir, thread.id, 'workspace', 'repo-a')
      },
      {
        repoName: 'repo-b',
        branch: 'cowoo/update-session-schema',
        path: join(paths.threadsDir, thread.id, 'workspace', 'repo-b')
      }
    ])
    for (const { path, branch } of expanded) {
      expect(
        execFileSync('git', ['-C', path, 'branch', '--show-current'], { encoding: 'utf8' }).trim()
      ).toBe(branch)
    }
    await removeThreadWorktrees(paths, project, { ...isolated, worktrees: expanded })
    expect(existsSync(join(paths.threadsDir, 'thread-1', 'workspace'))).toBe(false)
  })

  it('rolls back newly registered checkouts after a Git failure and keeps existing worktrees', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-wt-rollback-'))
    tempDirs.push(root)
    const paths = resolveCowooPaths(join(root, '.cowoo'))
    const repos = ['existing', 'first', 'last'].map((name) => {
      const path = join(root, name)
      initGitRepo(path)
      return { name, path, isGit: true }
    })
    const project: Project = {
      id: 'project',
      name: 'Demo',
      repos,
      defaultWorkspaceMode: 'worktree',
      createdAt: 1,
      updatedAt: 1
    }
    const thread: Thread = {
      id: 'thread',
      projectId: project.id,
      title: 'Demo',
      workspaceMode: 'worktree',
      worktrees: [],
      pinned: false,
      status: 'idle',
      createdAt: 1,
      updatedAt: 1
    }
    const worktrees = await provisionThreadWorktrees(paths, project, thread, {
      repos: ['existing'],
      branchName: 'existing'
    })
    const existing = worktrees[0]!
    writeFileSync(join(existing.path, 'keep.txt'), 'Uncommitted work\n')

    const hooks = join(root, 'hooks')
    mkdirSync(hooks)
    const hook = join(hooks, 'post-checkout')
    writeFileSync(hook, '#!/bin/sh\necho "Forced checkout failure" >&2\nexit 1\n', { mode: 0o755 })
    execFileSync('git', ['-C', repos[2]!.path, 'config', 'core.hooksPath', hooks])

    const request = { repos: ['existing', 'first', 'last'], branchName: 'batch' }
    const current = { ...thread, worktrees }
    await expect(provisionThreadWorktrees(paths, project, current, request)).rejects.toThrow(
      /Forced checkout failure/
    )
    const workspace = join(paths.threadsDir, thread.id, 'workspace')
    expect(readdirSync(workspace)).toEqual(['existing'])
    expect(existsSync(join(existing.path, 'keep.txt'))).toBe(true)
    for (const repo of repos.slice(1)) {
      const registrations = execFileSync(
        'git',
        ['-C', repo.path, 'worktree', 'list', '--porcelain'],
        { encoding: 'utf8' }
      )
      expect(registrations).not.toContain(workspace)
    }

    rmSync(hook)
    expect(
      (await provisionThreadWorktrees(paths, project, current, request)).map(
        (mount) => mount.repoName
      )
    ).toEqual(request.repos)
  })
})
