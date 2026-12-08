import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Project } from '@cowoo/shared'
import { afterEach, describe, expect, it } from 'vitest'
import {
  normalizeSessionPath,
  resolveGitRepoInfo,
  SessionProjectMatcher
} from './session-project-matcher.js'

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
    repos: repoPaths.map((p, idx) => ({ name: `repo-${idx}`, path: p, isGit: true })),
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

  it('normalizeSessionPath accepts file:// and rejects remote URI schemes', () => {
    const root = makeTempDir('cowoo-norm-path-')
    mkdirSync(root, { recursive: true })
    const normalized = normalizeSessionPath(`file://${root}`)
    expect(normalized).toBe(normalizeSessionPath(root))
    expect(normalizeSessionPath('vscode-remote://ssh-remote+host/work')).toBeNull()
    expect(normalizeSessionPath('https://example.com/repo')).toBeNull()
  })

  it('resolveGitRepoInfo returns null for missing paths without walking parents', () => {
    const root = makeTempDir('cowoo-missing-git-')
    mkdirSync(join(root, '.git'), { recursive: true })
    const missing = join(root, 'deleted-leaf')
    expect(resolveGitRepoInfo(missing)).toBeNull()
  })

  it('resolveGitRepoInfo stops at homeDir and does not treat home as a repo root', () => {
    const home = normalizeSessionPath(homedir())
    expect(home).toBeTruthy()
    expect(resolveGitRepoInfo(home!)).toBeNull()
  })

  it('resolveGitRepoInfo distinguishes worktree, submodule, and standard repos', () => {
    const root = makeTempDir('cowoo-git-info-')
    const mainRepo = join(root, 'main')
    const mainGit = join(mainRepo, '.git')
    const wtMeta = join(mainGit, 'worktrees', 'feat')
    const worktree = join(root, 'wt')
    mkdirSync(wtMeta, { recursive: true })
    mkdirSync(worktree, { recursive: true })
    writeFileSync(join(wtMeta, 'commondir'), '../..\n', 'utf8')
    writeFileSync(join(worktree, '.git'), `gitdir: ${wtMeta}\n`, 'utf8')

    const mainInfo = resolveGitRepoInfo(mainRepo)
    expect(mainInfo?.repoRoot).toBe(normalizeSessionPath(mainRepo))
    expect(mainInfo?.commonDir).toBe(normalizeSessionPath(mainGit))

    const wtInfo = resolveGitRepoInfo(worktree)
    expect(wtInfo?.repoRoot).toBe(normalizeSessionPath(mainRepo))
    expect(wtInfo?.commonDir).toBe(normalizeSessionPath(mainGit))

    const subRoot = join(root, 'submodule')
    const subGitDir = join(root, 'modules', 'sub')
    mkdirSync(subRoot, { recursive: true })
    mkdirSync(subGitDir, { recursive: true })
    writeFileSync(join(subRoot, '.git'), `gitdir: ${subGitDir}\n`, 'utf8')
    const subInfo = resolveGitRepoInfo(subRoot)
    expect(subInfo?.repoRoot).toBe(normalizeSessionPath(subRoot))
    expect(subInfo?.commonDir).toBe(normalizeSessionPath(subGitDir))
  })

  it('inspectPath caches exists and gitInfo for reuse', () => {
    const root = makeTempDir('cowoo-inspect-')
    const repo = join(root, 'repo')
    mkdirSync(join(repo, '.git'), { recursive: true })
    const matcher = new SessionProjectMatcher([])
    const path = normalizeSessionPath(repo)!
    const first = matcher.inspectPath(path)
    const second = matcher.inspectPath(path)
    expect(first.exists).toBe(true)
    expect(first.gitInfo?.repoRoot).toBe(path)
    expect(second).toEqual(first)
  })
})
