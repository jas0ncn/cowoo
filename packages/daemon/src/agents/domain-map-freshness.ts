import { access } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { ProjectDomainMapFreshnessSchema, type ProjectDomainMapFreshness } from '@cowoo/shared'

export interface MountedRepoRef {
  readonly name: string
  readonly path: string
}

export interface CheckDomainMapFreshnessOptions {
  readonly removedRepo?: boolean
  readonly previousRepoNames?: readonly string[]
  readonly now?: () => number
}

const FENCED_CODE_BLOCK_REGEX = /```[\s\S]*?```/g
const INLINE_BACKTICK_REGEX = /`([^`\r\n]+)`/g
const URL_SCHEME_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//
const WINDOWS_DRIVE_REGEX = /^[a-zA-Z]:[\\/]/
const DISALLOWED_CHARS_REGEX = /[\s*?{}<>=|"'$`\\]/

function isContainedOrEqual(rootDir: string, candidatePath: string): boolean {
  const rel = relative(rootDir, candidatePath)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..'))
}

function normalizeCandidatePath(rawToken: string): string | null {
  const token = rawToken.trim()
  if (!token) return null
  if (DISALLOWED_CHARS_REGEX.test(token)) return null
  if (URL_SCHEME_REGEX.test(token) || token.toLowerCase().startsWith('mailto:')) return null
  if (token.startsWith('-') || token.startsWith('@')) return null
  if (
    token.startsWith('/') ||
    token === '~' ||
    token.startsWith('~/') ||
    WINDOWS_DRIVE_REGEX.test(token)
  ) {
    return null
  }
  if (!token.includes('/')) return null

  const withoutLeadingDot = token.startsWith('./') ? token.slice(2) : token
  const strippedTrailing = withoutLeadingDot.replace(/\/+$/, '')
  if (!strippedTrailing) return null

  const segments = strippedTrailing.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return null
  }
  return strippedTrailing
}

export function extractRepoRelativePaths(content: string): string[] {
  const withoutFences = content.replace(FENCED_CODE_BLOCK_REGEX, '')
  const seen = new Set<string>()
  const paths: string[] = []

  for (const match of withoutFences.matchAll(INLINE_BACKTICK_REGEX)) {
    const normalized = normalizeCandidatePath(match[1] ?? '')
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    paths.push(normalized)
  }

  return paths
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath)
    return true
  } catch {
    return false
  }
}

function candidateFilesForPath(relPath: string, repos: readonly MountedRepoRef[]): string[] {
  const candidates: string[] = []
  const seen = new Set<string>()

  const pushCandidate = (repoRoot: string, subPath: string): void => {
    const resolvedRoot = resolve(repoRoot)
    const resolvedTarget = resolve(resolvedRoot, subPath)
    if (!isContainedOrEqual(resolvedRoot, resolvedTarget)) return
    if (!seen.has(resolvedTarget)) {
      seen.add(resolvedTarget)
      candidates.push(resolvedTarget)
    }
  }

  const matchedRepos = repos.filter(
    (repo) => relPath === repo.name || relPath.startsWith(`${repo.name}/`)
  )
  for (const repo of matchedRepos) {
    const subPath = relPath === repo.name ? '.' : relPath.slice(repo.name.length + 1)
    pushCandidate(repo.path, subPath)
  }

  for (const repo of repos) {
    pushCandidate(repo.path, relPath)
  }

  return candidates
}

function detectRemovedRepo(
  content: string,
  paths: readonly string[],
  repos: readonly MountedRepoRef[],
  options?: CheckDomainMapFreshnessOptions
): boolean {
  if (options?.removedRepo) return true
  if (repos.length === 0 && paths.length > 0) return true
  if (!options?.previousRepoNames?.length) return false

  const activeNames = new Set(repos.map((repo) => repo.name))
  const removedNames = options.previousRepoNames.filter((name) => !activeNames.has(name))
  if (removedNames.length === 0) return false

  const backtickTokens = new Set<string>()
  const withoutFences = content.replace(FENCED_CODE_BLOCK_REGEX, '')
  for (const match of withoutFences.matchAll(INLINE_BACKTICK_REGEX)) {
    const token = (match[1] ?? '').trim().replace(/\/+$/, '')
    if (token) backtickTokens.add(token)
  }

  return removedNames.some(
    (name) =>
      backtickTokens.has(name) ||
      paths.some((relPath) => relPath === name || relPath.startsWith(`${name}/`))
  )
}

export async function checkDomainMapFreshness(
  content: string,
  repos: readonly MountedRepoRef[],
  options?: CheckDomainMapFreshnessOptions
): Promise<ProjectDomainMapFreshness> {
  const paths = extractRepoRelativePaths(content)
  const removedRepo = detectRemovedRepo(content, paths, repos, options)

  const checks = await Promise.all(
    paths.map(async (relPath) => {
      const candidates = candidateFilesForPath(relPath, repos)
      if (candidates.length === 0) return { relPath, exists: false }
      const results = await Promise.all(candidates.map((candidate) => pathExists(candidate)))
      return { relPath, exists: results.some(Boolean) }
    })
  )

  const missingPaths = checks.filter((item) => !item.exists).map((item) => item.relPath)
  const totalPaths = paths.length
  const staleRatio = totalPaths === 0 ? 0 : Math.min(1, missingPaths.length / totalPaths)
  const isStale = (totalPaths >= 3 && staleRatio >= 0.3) || removedRepo
  const checkedAt = Math.trunc((options?.now ?? Date.now)())

  return ProjectDomainMapFreshnessSchema.parse({
    totalPaths,
    missingPaths,
    staleRatio,
    checkedAt,
    isStale
  })
}
