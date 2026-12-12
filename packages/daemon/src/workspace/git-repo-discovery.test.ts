import type { Project, ProjectRepo, Thread } from '@cowoo/shared'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { discoverLocalGitRepos, resolveThreadGitTargets } from './git-repo-discovery.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('git-repo-discovery', () => {
  it('scans nested git repos up to maxDepth and prunes immediately inside a git repo', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-git-scan-'))
    tempDirs.push(root)

    // Depth 1 repo (with a nested git repo inside that MUST be pruned and ignored).
    const apiDir = join(root, 'api')
    mkdirSync(join(apiDir, '.git'), { recursive: true })
    mkdirSync(join(apiDir, 'nested-subrepo', '.git'), { recursive: true })

    // Depth 2 repo with a .git file (like worktree / submodule pointer).
    const webDir = join(root, 'apps', 'web')
    mkdirSync(webDir, { recursive: true })
    writeFileSync(join(webDir, '.git'), 'gitdir: /tmp/mock-gitdir\n', 'utf8')

    // Depth 3 repo (within default depth 4).
    const deepDir = join(root, 'group', 'sub', 'service')
    mkdirSync(join(deepDir, '.git'), { recursive: true })

    // Depth 5 repo (beyond maxDepth=4, should not be discovered).
    const tooDeepDir = join(root, 'a', 'b', 'c', 'd', 'too-deep')
    mkdirSync(join(tooDeepDir, '.git'), { recursive: true })

    // Ignored directories (node_modules and dot-directories) must be skipped.
    mkdirSync(join(root, 'node_modules', 'pkg', '.git'), { recursive: true })
    mkdirSync(join(root, '.cache', 'cached-repo', '.git'), { recursive: true })

    const outside = mkdtempSync(join(tmpdir(), 'cowoo-external-repo-'))
    tempDirs.push(outside)
    mkdirSync(join(outside, '.git'))
    symlinkSync(outside, join(root, 'outside'), 'dir')

    // Symlink cycle must not cause infinite recursion.
    symlinkSync(root, join(root, 'loop-link'), 'dir')

    const repos: ProjectRepo[] = [{ name: 'workspace', path: root, isGit: false }]
    const found = await discoverLocalGitRepos(repos, { maxDepth: 4 })

    expect(found.map((r) => r.repoName)).toEqual(['api', 'apps/web', 'group/sub/service'])
    expect(found.map((r) => r.workspacePrefix)).toEqual([
      'workspace/api',
      'workspace/apps/web',
      'workspace/group/sub/service'
    ])
  })

  it('strictly returns mounted worktrees only when thread is in worktree mode', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-git-wt-'))
    tempDirs.push(root)
    mkdirSync(join(root, 'local-only', '.git'), { recursive: true })

    const project: Project = {
      id: 'proj-1',
      name: 'Multi',
      repos: [{ name: 'parent', path: root, isGit: false }],
      defaultWorkspaceMode: 'local',
      createdAt: 1,
      updatedAt: 1
    }
    const wtThread: Thread = {
      id: 't-wt',
      projectId: 'proj-1',
      title: 'Isolated',
      workspaceMode: 'worktree',
      worktrees: [{ repoName: 'mounted', path: join(root, 'wt-mounted'), branch: 'cowoo/test' }],
      pinned: false,
      status: 'idle',
      createdAt: 1,
      updatedAt: 1
    }

    const targets = await resolveThreadGitTargets(project, wtThread)
    expect(targets).toHaveLength(1)
    expect(targets[0]?.repoName).toBe('mounted')
    expect(targets[0]?.fallbackBranch).toBe('cowoo/test')
  })
})
