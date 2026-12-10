import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Project } from '@cowoo/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionProjectMatcher } from './session-project-matcher.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeProject(id: string, name: string, repoPaths: string[]): Project {
  const now = Date.now()
  return {
    id,
    name,
    repos: repoPaths.map((p, idx) => ({ name: `repo-${idx}`, path: p, isGitRepo: true })),
    defaultWorkspaceMode: 'local',
    createdAt: now,
    updatedAt: now
  }
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('SessionProjectMatcher', () => {
  it('matches subdirectories and prefers the deepest nested project to avoid duplicates', () => {
    const root = makeTempDir('cowoo-matcher-')
    const parentRepo = join(root, 'monorepo')
    const nestedRepo = join(parentRepo, 'apps', 'web')
    const nestedSubdir = join(nestedRepo, 'src', 'components')
    mkdirSync(nestedSubdir, { recursive: true })

    const matcher = new SessionProjectMatcher([
      makeProject('proj-parent', 'Parent', [parentRepo]),
      makeProject('proj-nested', 'Nested Web', [nestedRepo])
    ])

    const alias = join(root, 'workspace')
    symlinkSync(parentRepo, alias, 'junction')
    expect(matcher.matchProject([nestedSubdir]).projectId).toBe('proj-nested')
    expect(matcher.matchProject([join(alias, 'packages', 'api')]).projectId).toBe('proj-parent')
    expect(matcher.matchProject([join(root, 'unrelated')]).projectId).toBeNull()
  })

  it('matches external Git worktrees via .git file and commondir without spawning git', () => {
    const root = makeTempDir('cowoo-worktree-matcher-')
    const mainRepo = join(root, 'main-repo')
    const mainGitDir = join(mainRepo, '.git')
    const wtGitMeta = join(mainGitDir, 'worktrees', 'feat-auth')
    const externalWorktree = join(root, 'wt-feat-auth')
    const wtSubdir = join(externalWorktree, 'src')

    mkdirSync(wtGitMeta, { recursive: true })
    mkdirSync(wtSubdir, { recursive: true })
    writeFileSync(join(wtGitMeta, 'commondir'), '../..\n', 'utf8')
    writeFileSync(join(externalWorktree, '.git'), `gitdir: ${wtGitMeta}\n`, 'utf8')

    const matcher = new SessionProjectMatcher([makeProject('proj-main', 'Main', [mainRepo])])
    expect(matcher.matchProject([wtSubdir]).projectId).toBe('proj-main')
  })

  it('shares matched sessions across multiple projects pointing to the same repository path', () => {
    const root = makeTempDir('cowoo-shared-path-')
    const repoPath = join(root, 'cowoo')
    const nestedPath = join(repoPath, 'packages', 'daemon')
    mkdirSync(nestedPath, { recursive: true })

    const matcher = new SessionProjectMatcher([
      makeProject('proj-worktree', 'cowoo-worktree', [repoPath]),
      makeProject('proj-local', 'cowoo', [repoPath]),
      makeProject('proj-parent', 'parent', [root])
    ])

    const match = matcher.matchProject([nestedPath])
    expect(match.projectIds).toEqual(['proj-worktree', 'proj-local'])
    expect(match.projectIds).not.toContain('proj-parent')
  })
})
