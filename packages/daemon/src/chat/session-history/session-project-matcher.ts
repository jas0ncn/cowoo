import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Project } from '@cowoo/shared'

const MAX_GIT_POINTER_BYTES = 64 * 1024

interface RepoMatchTarget {
  readonly projectId: string
  readonly realPath: string
}

async function normalizePath(raw: string): Promise<string | null> {
  const trimmed = raw.trim()
  if (!trimmed) return null
  let value = trimmed
  if (value.startsWith('file://')) {
    try {
      const url = new URL(value)
      if (url.hostname) return null
      value = fileURLToPath(url)
    } catch {
      return null
    }
  }
  const abs = resolve(value)
  let ancestor = abs
  while (true) {
    try {
      return resolve(await realpath(ancestor), relative(ancestor, abs))
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      const parent = dirname(ancestor)
      if ((code !== 'ENOENT' && code !== 'ENOTDIR') || parent === ancestor) return abs
      ancestor = parent
    }
  }
}

/**
 * Resolves the canonical Git common directory for a directory or worktree without spawning git.
 */
async function resolveGitCommonDir(startDir: string): Promise<string | null> {
  let current = startDir
  for (let depth = 0; depth < 12; depth++) {
    const dotGit = resolve(current, '.git')
    try {
      const info = await stat(dotGit)
      if (info.isDirectory()) return normalizePath(dotGit)
      if (!info.isFile() || info.size > MAX_GIT_POINTER_BYTES) return null
      const content = await readFile(dotGit, 'utf8')
      const match = content.match(/^gitdir:\s*(.+)$/m)
      if (!match?.[1]) return null
      const gitDir = resolve(current, match[1].trim())
      const commonFile = resolve(gitDir, 'commondir')
      const common = await stat(commonFile).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return null
      })
      if (!common) return normalizePath(gitDir)
      if (!common.isFile() || common.size > MAX_GIT_POINTER_BYTES) return null
      return normalizePath(resolve(gitDir, (await readFile(commonFile, 'utf8')).trim()))
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return null
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return null
}

/**
 * Matches external session working directories to Cowoo Projects using realpath prefixes and
 * shared Git common dirs (for external worktrees), always choosing the deepest matching project.
 */
export class SessionProjectMatcher {
  private readonly targets: readonly RepoMatchTarget[]
  private readonly gitDirCache = new Map<string, string | null>()

  private projectsByGitDir?: Map<string, Set<string>>
  private readonly paths = new Map<string, string | null>()

  private constructor(targets: RepoMatchTarget[]) {
    this.targets = targets.toSorted((a, b) => b.realPath.length - a.realPath.length)
  }

  static async create(projects: readonly Project[]): Promise<SessionProjectMatcher> {
    const targets: RepoMatchTarget[] = []
    for (const project of projects) {
      for (const repo of project.repos) {
        const realPath = await normalizePath(repo.path)
        if (!realPath) continue
        targets.push({
          projectId: project.id,
          realPath
        })
      }
    }
    return new SessionProjectMatcher(targets)
  }

  private async getGitCommonDir(dir: string): Promise<string | null> {
    if (this.gitDirCache.has(dir)) {
      return this.gitDirCache.get(dir) ?? null
    }
    const found = await resolveGitCommonDir(dir)
    this.gitDirCache.set(dir, found)
    return found
  }

  private async indexGitDirs(): Promise<Map<string, Set<string>>> {
    if (this.projectsByGitDir) return this.projectsByGitDir
    const index = new Map<string, Set<string>>()
    for (const target of this.targets) {
      const dir = await this.getGitCommonDir(target.realPath)
      if (!dir) continue
      const projects = index.get(dir) ?? new Set<string>()
      projects.add(target.projectId)
      index.set(dir, projects)
    }
    this.projectsByGitDir = index
    return index
  }

  async matchProject(candidatePaths: readonly (string | null | undefined)[]): Promise<{
    readonly projectId: string | null
    readonly projectIds: readonly string[]
    readonly matchedCwd: string | null
  }> {
    const normalizedCandidates: string[] = []
    for (const raw of candidatePaths) {
      if (!raw) continue
      if (!this.paths.has(raw)) this.paths.set(raw, await normalizePath(raw))
      const normalized = this.paths.get(raw)
      if (normalized) normalizedCandidates.push(normalized)
    }
    if (normalizedCandidates.length === 0) {
      return { projectId: null, projectIds: [], matchedCwd: null }
    }

    const bestProjectIds = new Set<string>()
    let bestDepth = -1
    let bestCwd: string | null = normalizedCandidates[0] ?? null

    // Pass 1: Direct path or subdirectory match (deepest repo prefix wins; equal-depth ties share).
    for (const candidate of normalizedCandidates) {
      for (const target of this.targets) {
        if (candidate === target.realPath || candidate.startsWith(`${target.realPath}${sep}`)) {
          if (target.realPath.length > bestDepth) {
            bestDepth = target.realPath.length
            bestProjectIds.clear()
            bestProjectIds.add(target.projectId)
            bestCwd = candidate
          } else if (target.realPath.length === bestDepth) {
            bestProjectIds.add(target.projectId)
          }
        }
      }
    }
    if (bestProjectIds.size > 0) {
      const projectIds = [...bestProjectIds]
      return { projectId: projectIds[0] ?? null, projectIds, matchedCwd: bestCwd }
    }

    // Pass 2: External Git worktree sharing the same git common dir.
    for (const candidate of normalizedCandidates) {
      const commonDir = await this.getGitCommonDir(candidate)
      if (!commonDir) continue
      const matches = (await this.indexGitDirs()).get(commonDir)
      if (!matches) continue
      const matchedIds = [...matches]
      return { projectId: matchedIds[0] ?? null, projectIds: matchedIds, matchedCwd: candidate }
    }

    return { projectId: null, projectIds: [], matchedCwd: normalizedCandidates[0] ?? null }
  }
}
