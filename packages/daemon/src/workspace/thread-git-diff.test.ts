import type { Project, Thread } from '@cowoo/shared'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { collectThreadGitDiff } from './thread-git-diff.js'
import { provisionThreadWorktrees, removeThreadWorktrees } from './thread-worktree-manager.js'

const tempDirs: string[] = []

function initRepo(dir: string): void {
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.email', 'test@cowoo.local'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.name', 'Cowoo Test'], { cwd: dir, stdio: 'ignore' })
  writeFileSync(join(dir, 'index.ts'), 'export const value = 1\n', 'utf8')
  writeFileSync(join(dir, 'legacy.ts'), 'export const old = true\n', 'utf8')
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' })
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('thread-git-diff', () => {
  it('collects modified, deleted, and untracked changes in local and worktree modes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-diff-'))
    tempDirs.push(root)

    const cowooHome = join(root, 'cowoo-home')
    const repoPath = join(root, 'web')
    initRepo(repoPath)

    const project: Project = {
      id: 'proj-diff',
      name: 'DiffDemo',
      workspaceRoot: join(cowooHome, 'projects', 'proj-diff', 'workspace'),
      defaultWorkspaceMode: 'local',
      repos: [{ name: 'web', path: repoPath, isGit: true }],
      createdAt: 1,
      updatedAt: 1
    }

    const localThread: Thread = {
      id: 'thread-local',
      projectId: project.id,
      title: 'Local Diff',
      workspaceMode: 'local',
      worktrees: [],
      pinned: false,
      status: 'idle',
      createdAt: 1,
      updatedAt: 1
    }

    // Mutate local repo: modify index.ts, delete legacy.ts, add untracked notes.md.
    writeFileSync(
      join(repoPath, 'index.ts'),
      'export const value = 2\nexport const next = 3\n',
      'utf8'
    )
    unlinkSync(join(repoPath, 'legacy.ts'))
    writeFileSync(join(repoPath, 'notes.md'), 'hello\nworld\n', 'utf8')

    const localDiff = await collectThreadGitDiff(project, localThread)
    expect(localDiff.totalFiles).toBe(3)
    expect(localDiff.repos[0]?.branch).toBe('main')

    const byPath = new Map(localDiff.repos[0]?.files.map((f) => [f.path, f]) ?? [])
    expect(byPath.get('index.ts')?.status).toBe('modified')
    expect(byPath.get('index.ts')?.additions).toBe(2)
    expect(byPath.get('index.ts')?.deletions).toBe(1)
    expect(byPath.get('legacy.ts')?.status).toBe('deleted')
    expect(byPath.get('notes.md')?.status).toBe('untracked')
    expect(byPath.get('notes.md')?.additions).toBe(2)
    expect(byPath.get('notes.md')?.patch).toContain('+hello')

    // Provision a clean worktree and verify local dirty files do not leak into worktree diff.
    const paths = resolveCowooPaths(cowooHome)
    const wtThread: Thread = { ...localThread, id: 'thread-wt', workspaceMode: 'worktree' }
    const worktrees = await provisionThreadWorktrees(paths, project, wtThread, {
      repos: ['web'],
      branchName: 'cowoo/diff-wt'
    })
    const activeWtThread: Thread = { ...wtThread, worktrees }

    const cleanWtDiff = await collectThreadGitDiff(project, activeWtThread)
    expect(cleanWtDiff.totalFiles).toBe(0)
    expect(cleanWtDiff.repos[0]?.branch).toBe('cowoo/diff-wt')

    // Mutate inside worktree only.
    writeFileSync(join(worktrees[0]!.path, 'feature.ts'), 'export const ok = true\n', 'utf8')
    const dirtyWtDiff = await collectThreadGitDiff(project, activeWtThread)
    expect(dirtyWtDiff.totalFiles).toBe(1)
    expect(dirtyWtDiff.repos[0]?.files[0]?.path).toBe('feature.ts')

    await removeThreadWorktrees(paths, project, activeWtThread)
  })
})
