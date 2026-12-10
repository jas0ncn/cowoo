import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import type { Project } from '@cowoo/shared'

interface RepoMatchTarget {
  readonly projectId: string
  readonly realPath: string
  readonly gitCommonDir: string | null
}

function normalizePath(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  let value = trimmed
  if (value.startsWith('file://')) {
    try {
      value = decodeURIComponent(new URL(value).pathname)
    } catch {
      return null
    }
  }
  const abs = resolve(value)
  let ancestor = abs
  while (true) {
    try {
      return resolve(realpathSync(ancestor), relative(ancestor, abs))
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
export function resolveGitCommonDir(startDir: string): string | null {
  let current = normalizePath(startDir)
  if (!current) return null
  for (let depth = 0; depth < 12; depth++) {
    const dotGit = resolve(current, '.git')
    if (existsSync(dotGit)) {
      try {
        const info = statSync(dotGit)
        if (info.isDirectory()) {
          return normalizePath(dotGit)
        }
        if (info.isFile()) {
          const content = readFileSync(dotGit, 'utf8')
          const match = content.match(/^gitdir:\s*(.+)$/m)
          if (!match?.[1]) return null
          const rawGitDir = match[1].trim()
          const gitDir = isAbsolute(rawGitDir) ? rawGitDir : resolve(current, rawGitDir)
          const commonFile = resolve(gitDir, 'commondir')
          if (existsSync(commonFile)) {
            const rel = readFileSync(commonFile, 'utf8').trim()
            if (rel) {
              const commonPath = isAbsolute(rel) ? rel : resolve(gitDir, rel)
              return normalizePath(commonPath)
            }
          }
          return normalizePath(gitDir)
        }
      } catch {
        return null
      }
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

  constructor(projects: readonly Project[]) {
    const targets: RepoMatchTarget[] = []
    for (const project of projects) {
      for (const repo of project.repos) {
        const realPath = normalizePath(repo.path)
        if (!realPath) continue
        targets.push({
          projectId: project.id,
          realPath,
          gitCommonDir: resolveGitCommonDir(realPath)
        })
      }
    }
    // Sort deepest paths first so nested projects win over parent-directory projects.
    this.targets = targets.toSorted((a, b) => b.realPath.length - a.realPath.length)
  }

  private getGitCommonDir(dir: string): string | null {
    if (this.gitDirCache.has(dir)) {
      return this.gitDirCache.get(dir) ?? null
    }
    const found = resolveGitCommonDir(dir)
    this.gitDirCache.set(dir, found)
    return found
  }

  matchProject(candidatePaths: readonly (string | null | undefined)[]): {
    readonly projectId: string | null
    readonly projectIds: readonly string[]
    readonly matchedCwd: string | null
  } {
    const normalizedCandidates: string[] = []
    for (const raw of candidatePaths) {
      if (!raw) continue
      const normalized = normalizePath(raw)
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
      const commonDir = this.getGitCommonDir(candidate)
      if (!commonDir) continue
      const matchedIds = [
        ...new Set(
          this.targets
            .filter((target) => target.gitCommonDir === commonDir)
            .map((target) => target.projectId)
        )
      ]
      if (matchedIds.length > 0) {
        return { projectId: matchedIds[0] ?? null, projectIds: matchedIds, matchedCwd: candidate }
      }
    }

    return { projectId: null, projectIds: [], matchedCwd: normalizedCandidates[0] ?? null }
  }
}
