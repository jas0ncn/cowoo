import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Project } from '@cowoo/shared'

export interface GitRepoInfo {
  readonly commonDir: string
  readonly repoRoot: string
}

export interface PathInspectInfo {
  readonly exists: boolean
  readonly gitInfo: GitRepoInfo | null
}

interface RepoMatchTarget {
  readonly projectId: string
  readonly realPath: string
  readonly gitCommonDir: string | null
}

/**
 * Normalizes a session/workspace path: local file:// URIs, absolute realpath with missing-leaf
 * suffix rejoin. Rejects non-file remote URI schemes.
 */
export function normalizeSessionPath(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const schemeMatch = trimmed.match(/^([a-z][a-z0-9+.-]*):\/\//i)
  if (schemeMatch) {
    const scheme = schemeMatch[1]?.toLowerCase() ?? ''
    if (scheme !== 'file') return null
  }

  let value = trimmed
  if (value.startsWith('file://')) {
    try {
      value = fileURLToPath(value)
    } catch {
      try {
        value = decodeURIComponent(new URL(value).pathname)
      } catch {
        return null
      }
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

function tryGitAt(current: string): GitRepoInfo | null {
  const dotGit = resolve(current, '.git')
  if (!existsSync(dotGit)) return null
  try {
    const info = statSync(dotGit)
    if (info.isDirectory()) {
      const commonDir = normalizeSessionPath(dotGit)
      return commonDir ? { commonDir, repoRoot: current } : null
    }
    if (!info.isFile()) return null
    const content = readFileSync(dotGit, 'utf8')
    const match = content.match(/^gitdir:\s*(.+)$/m)
    if (!match?.[1]) return null
    const rawGitDir = match[1].trim()
    const gitDir = isAbsolute(rawGitDir) ? rawGitDir : resolve(current, rawGitDir)
    const commonFile = resolve(gitDir, 'commondir')
    if (existsSync(commonFile)) {
      const rel = readFileSync(commonFile, 'utf8').trim()
      if (!rel) return null
      const commonPath = isAbsolute(rel) ? rel : resolve(gitDir, rel)
      const commonDir = normalizeSessionPath(commonPath)
      if (!commonDir) return null
      const repoRoot =
        basename(commonDir) === '.git' ? dirname(commonDir) : commonDir
      return { commonDir, repoRoot }
    }
    const normalizedGitDir = normalizeSessionPath(gitDir)
    return normalizedGitDir ? { commonDir: normalizedGitDir, repoRoot: current } : null
  } catch {
    return null
  }
}

/**
 * Resolves Git common dir + main repo root without spawning git.
 * Missing startDir returns null (no parent walk). Stops at homeDir / fs root.
 */
export function resolveGitRepoInfo(startDir: string): GitRepoInfo | null {
  let current = normalizeSessionPath(startDir)
  if (!current || !existsSync(current)) return null

  const homeDir = normalizeSessionPath(homedir())
  const fsRoot = normalizeSessionPath(parse(current).root) ?? parse(current).root
  if (current === homeDir || current === fsRoot) return null

  for (let depth = 0; depth < 12; depth++) {
    if (current === homeDir || current === fsRoot) break
    const found = tryGitAt(current)
    if (found) return found
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return null
}

/** @deprecated Prefer resolveGitRepoInfo; kept for callers that only need commonDir. */
export function resolveGitCommonDir(startDir: string): string | null {
  return resolveGitRepoInfo(startDir)?.commonDir ?? null
}

/**
 * Matches external session working directories to Cowoo Projects using realpath prefixes and
 * shared Git common dirs (for external worktrees), always choosing the deepest matching project.
 */
export class SessionProjectMatcher {
  private readonly targets: readonly RepoMatchTarget[]
  private readonly pathInfoCache = new Map<string, PathInspectInfo>()

  constructor(projects: readonly Project[]) {
    const targets: RepoMatchTarget[] = []
    for (const project of projects) {
      for (const repo of project.repos) {
        const realPath = normalizeSessionPath(repo.path)
        if (!realPath) continue
        targets.push({
          projectId: project.id,
          realPath,
          gitCommonDir: resolveGitRepoInfo(realPath)?.commonDir ?? null
        })
      }
    }
    // Deepest paths first; equal length keeps constructor / project order (stable sort).
    this.targets = targets.toSorted((a, b) => b.realPath.length - a.realPath.length)
  }

  inspectPath(normalizedPath: string): PathInspectInfo {
    const cached = this.pathInfoCache.get(normalizedPath)
    if (cached) return cached
    const exists = existsSync(normalizedPath)
    const info: PathInspectInfo = {
      exists,
      gitInfo: exists ? resolveGitRepoInfo(normalizedPath) : null
    }
    this.pathInfoCache.set(normalizedPath, info)
    return info
  }

  matchProject(candidatePaths: readonly (string | null | undefined)[]): {
    readonly projectId: string | null
    readonly projectIds: readonly string[]
    readonly matchedCwd: string | null
  } {
    const normalizedCandidates: string[] = []
    for (const raw of candidatePaths) {
      if (!raw) continue
      const normalized = normalizeSessionPath(raw)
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
      // Preserve constructor project order among equal-depth hits.
      const projectIds = [
        ...new Set(
          this.targets
            .filter((t) => bestProjectIds.has(t.projectId))
            .map((t) => t.projectId)
        )
      ]
      return { projectId: projectIds[0] ?? null, projectIds, matchedCwd: bestCwd }
    }

    // Pass 2: External Git worktree sharing the same git common dir.
    for (const candidate of normalizedCandidates) {
      const commonDir = this.inspectPath(candidate).gitInfo?.commonDir ?? null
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
