import type { Project, ProjectRepo, Thread } from '@cowoo/shared'
import { access, readdir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'

import { checkedProjectDirectory, isWithinRoot } from './project-directory.js'

export const DEFAULT_LOCAL_GIT_SCAN_DEPTH = 4
const MAX_DISCOVERED_REPOS = 64

const IGNORED_DIR_NAMES = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  'vendor',
  'coverage',
  '__pycache__',
  'venv'
])

export interface DiscoveredGitRepo {
  readonly repoId: string
  readonly repoName: string
  readonly repoPath: string
  readonly workspacePrefix: string
  readonly fallbackBranch: string | null
  readonly scopePathPrefix?: string
}

function toPosixPath(input: string): string {
  return sep === '\\' ? input.split(sep).join('/') : input
}

async function safeRealpath(dirPath: string): Promise<string> {
  try {
    return await realpath(dirPath)
  } catch {
    return resolve(dirPath)
  }
}

async function isDirectorySafe(dirPath: string): Promise<boolean> {
  try {
    return (await stat(dirPath)).isDirectory()
  } catch {
    return false
  }
}

async function hasGitMarker(dirPath: string): Promise<boolean> {
  return access(join(dirPath, '.git')).then(
    () => true,
    () => false
  )
}

function shouldSkipChildDir(name: string): boolean {
  return name.startsWith('.') || IGNORED_DIR_NAMES.has(name)
}

export async function discoverLocalGitRepos(
  projectRepos: readonly ProjectRepo[],
  options?: { readonly maxDepth?: number }
): Promise<DiscoveredGitRepo[]> {
  const maxDepth = Math.max(0, options?.maxDepth ?? DEFAULT_LOCAL_GIT_SCAN_DEPTH)
  const visitedDirs = new Set<string>()
  const seenRepos = new Set<string>()
  const singleContainerRoot =
    projectRepos.length === 1 &&
    projectRepos[0] !== undefined &&
    !(await hasGitMarker(resolve(projectRepos[0].path)))

  const discovered: DiscoveredGitRepo[] = []

  const walk = async (
    root: ProjectRepo,
    rootAbs: string,
    currentAbs: string,
    boundary: string,
    depth: number
  ): Promise<void> => {
    if (discovered.length >= MAX_DISCOVERED_REPOS) {
      return
    }
    const canonical = await realpath(currentAbs).catch(() => null)
    if (!canonical || !isWithinRoot(boundary, canonical) || visitedDirs.has(canonical)) {
      return
    }
    visitedDirs.add(canonical)

    // Prune immediately once a Git repository root (.git dir or worktree/submodule file) is found.
    if (await hasGitMarker(currentAbs)) {
      if (seenRepos.has(canonical)) {
        return
      }
      seenRepos.add(canonical)
      const rel = relative(rootAbs, currentAbs)
      const relPosix = rel ? toPosixPath(rel) : ''
      const workspacePrefix = relPosix ? `${root.name}/${relPosix}` : root.name
      const repoName = singleContainerRoot && relPosix ? relPosix : workspacePrefix
      discovered.push({
        repoId: workspacePrefix,
        repoName,
        repoPath: currentAbs,
        workspacePrefix,
        fallbackBranch: null
      })
      return
    }

    if (depth >= maxDepth) {
      return
    }

    let entries
    try {
      entries = await readdir(currentAbs, { withFileTypes: true })
    } catch {
      return
    }

    entries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      if (discovered.length >= MAX_DISCOVERED_REPOS) {
        break
      }
      if (shouldSkipChildDir(entry.name)) {
        continue
      }
      if (!entry.isDirectory() && !entry.isSymbolicLink()) {
        continue
      }
      const childAbs = join(currentAbs, entry.name)
      if (entry.isSymbolicLink() && !(await isDirectorySafe(childAbs))) {
        continue
      }
      await walk(root, rootAbs, childAbs, boundary, depth + 1)
    }
  }

  for (const root of projectRepos) {
    const rootAbs = resolve(root.path)
    if (!(await isDirectorySafe(rootAbs))) {
      continue
    }
    const boundary = await realpath(rootAbs).catch(() => null)
    if (boundary) await walk(root, rootAbs, rootAbs, boundary, 0)
  }

  return discovered
}

export async function mapGitRepos<T>(
  targets: readonly DiscoveredGitRepo[],
  collect: (target: DiscoveredGitRepo) => Promise<T>
): Promise<T[]> {
  const results: T[] = []
  const concurrency = 3
  for (let i = 0; i < targets.length; i += concurrency) {
    const batch = targets.slice(i, i + concurrency)
    results.push(...(await Promise.all(batch.map(collect))))
  }
  return results
}

async function findEnclosingGitRepo(targetAbs: string, stopAtAbs: string): Promise<string | null> {
  const boundary = await safeRealpath(stopAtAbs)
  let cursor = resolve(targetAbs)
  while (true) {
    if (await hasGitMarker(cursor)) return cursor
    if ((await safeRealpath(cursor)) === boundary) return null
    const parent = dirname(cursor)
    if (parent === cursor) return null
    cursor = parent
  }
}

export async function resolveThreadGitTargets(
  project: Project,
  thread: Thread,
  options?: { readonly maxDepth?: number }
): Promise<DiscoveredGitRepo[]> {
  // Worktree mode must strictly expose only mounted worktrees, never scan writable local repos.
  if (thread.workspaceMode === 'worktree') {
    return thread.worktrees.map((wt) => ({
      repoId: wt.repoName,
      repoName: wt.repoName,
      repoPath: wt.path,
      workspacePrefix: wt.repoName,
      fallbackBranch: wt.branch
    }))
  }
  if (thread.localWorkspaceSubpath && project.repos[0]) {
    const projectRootAbs = resolve(project.repos[0].path)
    const targetAbs = await checkedProjectDirectory(
      projectRootAbs,
      thread.localWorkspaceSubpath
    ).catch(() => null)
    if (!targetAbs) return []
    const mountName = basename(targetAbs)
    const scopedRepos = await discoverLocalGitRepos(
      [{ name: mountName, path: targetAbs, isGit: await hasGitMarker(targetAbs) }],
      options
    )
    if (scopedRepos.length > 0) return scopedRepos
    const enclosing = await findEnclosingGitRepo(targetAbs, projectRootAbs)
    if (!enclosing) return []
    const scopePathPrefix = toPosixPath(relative(enclosing, targetAbs))
    return [
      {
        repoId: mountName,
        repoName: project.repos[0].name,
        repoPath: enclosing,
        workspacePrefix: mountName,
        fallbackBranch: null,
        ...(scopePathPrefix ? { scopePathPrefix } : {})
      }
    ]
  }
  return discoverLocalGitRepos(project.repos, options)
}
