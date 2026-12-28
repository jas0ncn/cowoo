import { GIT_COMMIT_SHA_RE, type GitCommitChangedFile, type GitCommitSummary } from '@cowoo/shared'
import { mapSingleStatusCode, runGitReadOnly } from './git-command-runner.js'
import type { DiscoveredGitRepo } from './git-repo-discovery.js'

export const MAX_PATCH_BYTES = 128 * 1024
export const MAX_AHEAD_SHAS = 200
export const RECORD_SEP = '\x1e'
export const FIELD_SEP = '\x1f'
export const COMMIT_LOG_FORMAT = `${RECORD_SEP}%H${FIELD_SEP}%h${FIELD_SEP}%P${FIELD_SEP}%an${FIELD_SEP}%ae${FIELD_SEP}%ct${FIELD_SEP}%s${FIELD_SEP}%b${FIELD_SEP}`

export function assertValidSha(sha: string): string {
  const trimmed = sha.trim()
  if (!GIT_COMMIT_SHA_RE.test(trimmed)) {
    throw new Error(`Invalid commit SHA: ${sha}`)
  }
  return trimmed
}

export function assertWithinScope(target: DiscoveredGitRepo, normalizedPath: string): void {
  const prefix = target.scopePathPrefix
  if (!prefix) return
  if (normalizedPath !== prefix && !normalizedPath.startsWith(`${prefix}/`)) {
    throw new Error(`File path is outside thread workspace scope: ${normalizedPath}`)
  }
}

export function scopePathArgs(target: DiscoveredGitRepo): string[] {
  return target.scopePathPrefix ? ['--', target.scopePathPrefix] : []
}

export function parseFirstParentSha(parentsRaw: string | undefined): string | null {
  const first = (parentsRaw ?? '').trim().split(/\s+/).find(Boolean)
  return first ?? null
}

export function commitDiffRangeArgs(sha: string, firstParentSha: string | null): string[] {
  return firstParentSha ? [firstParentSha, sha] : ['--root', sha]
}

export function parseShortstat(tail: string): {
  filesChanged: number
  additions: number
  deletions: number
} {
  const filesMatch = /(\d+)\s+files?\s+changed/.exec(tail)
  const addMatch = /(\d+)\s+insertions?\(\+\)/.exec(tail)
  const delMatch = /(\d+)\s+deletions?\(-\)/.exec(tail)
  return {
    filesChanged: filesMatch ? Number.parseInt(filesMatch[1]!, 10) : 0,
    additions: addMatch ? Number.parseInt(addMatch[1]!, 10) : 0,
    deletions: delMatch ? Number.parseInt(delMatch[1]!, 10) : 0
  }
}

export function parseCommitLogRecords(
  raw: string,
  aheadShas: ReadonlySet<string>
): GitCommitSummary[] {
  const commits: GitCommitSummary[] = []
  for (const record of raw.split(RECORD_SEP)) {
    if (!record.trim()) continue
    const parts = record.split(FIELD_SEP)
    if (parts.length < 8) continue
    const sha = (parts[0] ?? '').trim()
    if (!sha) continue
    const shortSha = (parts[1] ?? sha.slice(0, 7)).trim()
    const parents = (parts[2] ?? '').trim().split(/\s+/).filter(Boolean)
    const authorName = (parts[3] ?? '').trim()
    const authorEmail = (parts[4] ?? '').trim()
    const epochSec = Number.parseInt((parts[5] ?? '0').trim(), 10)
    const subject = (parts[6] ?? '').trim()
    const body = (parts[7] ?? '').trim()
    const stats = parseShortstat(parts.slice(8).join(FIELD_SEP))
    commits.push({
      sha,
      shortSha,
      subject,
      ...(body ? { body } : {}),
      authorName,
      authorEmail,
      authoredAt: Number.isFinite(epochSec) && epochSec > 0 ? epochSec * 1000 : 0,
      isAhead: aheadShas.has(sha),
      isMerge: parents.length > 1,
      filesChanged: stats.filesChanged,
      additions: stats.additions,
      deletions: stats.deletions
    })
  }
  return commits
}

export async function resolveAheadShas(
  repoPath: string,
  currentBranch: string | null
): Promise<Set<string>> {
  const upstreamRange = await runGitReadOnly(repoPath, [
    'rev-list',
    `--max-count=${MAX_AHEAD_SHAS}`,
    '@{upstream}..HEAD'
  ])
  if (upstreamRange !== null) {
    return new Set(
      upstreamRange
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    )
  }

  // Fallback for unpushed branches (e.g., cowoo/* worktrees) without tracking upstream.
  const baseCandidates = [
    'refs/remotes/origin/HEAD',
    'refs/remotes/origin/main',
    'refs/remotes/origin/master',
    'refs/heads/main',
    'refs/heads/master'
  ]
  const currentRef = currentBranch ? `refs/heads/${currentBranch}` : null
  for (const ref of baseCandidates) {
    if (currentRef && ref === currentRef) continue
    const resolvedBase = (
      await runGitReadOnly(repoPath, ['rev-parse', '--verify', '-q', ref])
    )?.trim()
    if (!resolvedBase) continue
    const headSha = (
      await runGitReadOnly(repoPath, ['rev-parse', '--verify', '-q', 'HEAD'])
    )?.trim()
    if (!headSha || resolvedBase === headSha) return new Set()
    const raw = await runGitReadOnly(repoPath, [
      'rev-list',
      `--max-count=${MAX_AHEAD_SHAS}`,
      `${resolvedBase}..HEAD`
    ])
    if (raw !== null) {
      return new Set(
        raw
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
      )
    }
  }
  return new Set()
}

export function parseNumstatZ(
  raw: string | null
): Map<string, { additions: number; deletions: number }> {
  const map = new Map<string, { additions: number; deletions: number }>()
  if (!raw) return map
  const tokens = raw.split('\0')
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (!token) continue
    const parts = token.split('\t')
    if (parts.length < 3) continue
    const adds = Number.parseInt(parts[0] ?? '0', 10)
    const dels = Number.parseInt(parts[1] ?? '0', 10)
    let filePath = parts.slice(2).join('\t')
    if (!filePath) {
      const nextPath = tokens[i + 2]
      i += 2
      if (!nextPath) continue
      filePath = nextPath
    }
    map.set(filePath, {
      additions: Number.isFinite(adds) && adds > 0 ? adds : 0,
      deletions: Number.isFinite(dels) && dels > 0 ? dels : 0
    })
  }
  return map
}

export function parseNameStatusZ(
  raw: string,
  statsMap: ReadonlyMap<string, { additions: number; deletions: number }>
): GitCommitChangedFile[] {
  const files: GitCommitChangedFile[] = []
  const tokens = raw.split('\0')
  let i = 0
  while (i < tokens.length) {
    const statusToken = tokens[i]
    i += 1
    if (!statusToken) continue
    const code = statusToken[0] ?? 'M'
    if (code === 'R' || code === 'C') {
      const originalPath = tokens[i]
      const nextPath = tokens[i + 1]
      i += 2
      if (!nextPath) continue
      const counts = statsMap.get(nextPath)
      files.push({
        path: nextPath,
        ...(originalPath ? { originalPath } : {}),
        status: 'renamed',
        additions: counts?.additions ?? 0,
        deletions: counts?.deletions ?? 0
      })
      continue
    }
    const filePath = tokens[i]
    i += 1
    if (!filePath) continue
    const counts = statsMap.get(filePath)
    files.push({
      path: filePath,
      status: mapSingleStatusCode(code),
      additions: counts?.additions ?? 0,
      deletions: counts?.deletions ?? 0
    })
  }
  return files
}

export function truncatePatch(rawPatch: string): {
  patch: string
  truncated: boolean
  isBinary: boolean
  additions: number
  deletions: number
} {
  const isBinary =
    rawPatch.includes('Binary files ') ||
    rawPatch.includes('GIT binary patch') ||
    rawPatch.includes('\0')
  let patch = isBinary ? '' : rawPatch
  let truncated = false
  if (Buffer.byteLength(patch, 'utf8') > MAX_PATCH_BYTES) {
    truncated = true
    patch = Buffer.from(patch, 'utf8').subarray(0, MAX_PATCH_BYTES).toString('utf8')
    const lastNewline = patch.lastIndexOf('\n')
    if (lastNewline > 0) patch = patch.slice(0, lastNewline)
  }
  let additions = 0
  let deletions = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) additions += 1
    else if (line.startsWith('-') && !line.startsWith('---')) deletions += 1
  }
  return { patch, truncated, isBinary, additions, deletions }
}

export async function enrichMergeCommitShortstats(
  repoPath: string,
  commits: GitCommitSummary[],
  pathArgs: readonly string[]
): Promise<GitCommitSummary[]> {
  if (!commits.some((c) => c.isMerge)) return commits
  return Promise.all(
    commits.map(async (commit) => {
      if (!commit.isMerge) return commit
      const raw = await runGitReadOnly(repoPath, [
        'diff',
        '--shortstat',
        `${commit.sha}^1`,
        commit.sha,
        ...pathArgs
      ])
      if (!raw) return commit
      const stats = parseShortstat(raw)
      return {
        ...commit,
        filesChanged: stats.filesChanged,
        additions: stats.additions,
        deletions: stats.deletions
      }
    })
  )
}
