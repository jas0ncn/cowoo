import type { GitAttributionLineRange, Project, Thread } from '@cowoo/shared'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import {
  clearFileAttributions,
  normalizeLineRanges,
  upsertFileAttributionRanges
} from './git-change-attribution-store.js'
import { runGitReadOnly } from './git-command-runner.js'
import { mapGitRepos, resolveThreadGitTargets } from './git-repo-discovery.js'

const MAX_DIFF_FILE_BYTES = 256 * 1024
const MAX_SNAPSHOT_FILES = 80

export interface RepoBeforeSnapshot {
  readonly repoRealpath: string
  readonly headSha: string
  readonly dirtyFiles: Map<string, string | null>
}

export interface WorkspaceGitSnapshot {
  readonly repos: RepoBeforeSnapshot[]
}

export async function resolveRepoRealpath(repoPath: string): Promise<string> {
  try {
    return await realpath(repoPath)
  } catch {
    return resolve(repoPath)
  }
}

export async function resolveRepoHeadSha(repoPath: string): Promise<string> {
  return (await runGitReadOnly(repoPath, ['rev-parse', '--verify', 'HEAD']))?.trim() || 'UNBORN'
}

async function readSmallTextFile(fullPath: string): Promise<string | null> {
  try {
    const st = await lstat(fullPath)
    if (!st.isFile() || st.size > MAX_DIFF_FILE_BYTES) return null
    const buf = await readFile(fullPath)
    if (buf.includes(0)) return null
    return buf.toString('utf8')
  } catch {
    return null
  }
}

async function listDirtyFilePaths(repoPath: string): Promise<Set<string> | null> {
  const raw = await runGitReadOnly(repoPath, ['status', '--porcelain=v1', '-z', '-uall'])
  if (raw === null) return null
  const result = new Set<string>()
  const tokens = raw.split('\0')
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (!token || token.length < 4) continue
    const x = token[0] ?? ' '
    const y = token[1] ?? ' '
    const filePath = token.slice(3)
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') i += 1
    if (filePath) result.add(filePath)
  }
  return result
}

function splitLines(text: string): string[] {
  if (!text) return []
  const lines = text.split(/\r?\n/)
  if (lines.length > 0 && lines.at(-1) === '') lines.pop()
  return lines
}

/**
 * Computes edited 1-based line ranges between before/after text plus a remapper for untouched lines.
 * Uses prefix/suffix trimming + LCS on bounded middle windows for exact, dependency-free diffs.
 */
export function computeEditedLineDiff(
  beforeText: string | null,
  afterText: string | null
): {
  readonly ranges: GitAttributionLineRange[]
  readonly remapLine: (oldLine: number) => number | null
} {
  const before = beforeText ? splitLines(beforeText) : []
  const after = afterText ? splitLines(afterText) : []

  if (before.length === 0 && after.length === 0) {
    return { ranges: [], remapLine: () => null }
  }
  if (before.length === 0) {
    return {
      ranges: [{ side: 'new', start: 1, end: after.length }],
      remapLine: () => null
    }
  }
  if (after.length === 0) {
    return {
      ranges: [{ side: 'old', start: 1, end: before.length }],
      remapLine: () => null
    }
  }

  let prefix = 0
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) {
    prefix += 1
  }
  let suffix = 0
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1
  }

  if (prefix + suffix >= before.length && prefix + suffix >= after.length) {
    return { ranges: [], remapLine: (ln) => ln }
  }

  const midBefore = before.slice(prefix, before.length - suffix)
  const midAfter = after.slice(prefix, after.length - suffix)
  const lineMap = new Map<number, number>()
  for (let i = 0; i < prefix; i++) lineMap.set(i + 1, i + 1)
  for (let i = 0; i < suffix; i++) {
    lineMap.set(before.length - suffix + 1 + i, after.length - suffix + 1 + i)
  }

  // Run exact LCS for reasonable middle windows; fall back to full changed block for huge edits.
  if (midBefore.length * midAfter.length <= 250_000) {
    const m = midBefore.length
    const n = midAfter.length
    const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1))
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i]![j] =
          midBefore[i] === midAfter[j]
            ? dp[i + 1]![j + 1]! + 1
            : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
      }
    }
    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (midBefore[i] === midAfter[j]) {
        lineMap.set(prefix + i + 1, prefix + j + 1)
        i += 1
        j += 1
      } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
        i += 1
      } else {
        j += 1
      }
    }
  }

  const matchedAfter = new Set<number>(lineMap.values())
  const ranges: GitAttributionLineRange[] = []
  for (let ln = 1; ln <= after.length; ln++) {
    if (!matchedAfter.has(ln)) ranges.push({ side: 'new', start: ln, end: ln })
  }
  for (let ln = 1; ln <= before.length; ln++) {
    if (!lineMap.has(ln)) ranges.push({ side: 'old', start: ln, end: ln })
  }

  return {
    ranges: normalizeLineRanges(ranges),
    remapLine: (oldLine) => lineMap.get(oldLine) ?? null
  }
}

export function remapRangesWithLineMap(
  ranges: readonly GitAttributionLineRange[],
  remapLine: (oldLine: number) => number | null
): GitAttributionLineRange[] {
  const next: GitAttributionLineRange[] = []
  for (const seg of ranges) {
    if (seg.side === 'old') {
      next.push(seg)
      continue
    }
    for (let ln = seg.start; ln <= seg.end; ln++) {
      const mapped = remapLine(ln)
      if (mapped != null) next.push({ side: 'new', start: mapped, end: mapped })
    }
  }
  return normalizeLineRanges(next)
}

export async function captureWorkspaceGitSnapshot(
  project: Project,
  thread: Thread
): Promise<WorkspaceGitSnapshot> {
  const repos = await mapGitRepos(
    await resolveThreadGitTargets(project, thread),
    async (target) => {
      const repoRealpath = await resolveRepoRealpath(target.repoPath)
      const headSha = await resolveRepoHeadSha(target.repoPath)
      const dirtySet = await listDirtyFilePaths(target.repoPath)
      if (!dirtySet) return null
      const dirtyFiles = new Map<string, string | null>()
      let count = 0
      for (const filePath of dirtySet) {
        if (count++ >= MAX_SNAPSHOT_FILES) break
        dirtyFiles.set(filePath, await readSmallTextFile(resolve(target.repoPath, filePath)))
      }
      return { repoRealpath, headSha, dirtyFiles }
    }
  )
  return { repos: repos.filter((repo) => repo !== null) }
}

export async function recordAgentTurnAttribution(
  db: DatabaseSync,
  snapshot: WorkspaceGitSnapshot,
  context: {
    readonly project: Project
    readonly thread: Thread
    readonly agentId: string
    readonly messageId: string
  }
): Promise<void> {
  const beforeByRepo = new Map(snapshot.repos.map((r) => [r.repoRealpath, r]))
  const targets = await resolveThreadGitTargets(context.project, context.thread)

  await mapGitRepos(targets, async (target) => {
    const repoRealpath = await resolveRepoRealpath(target.repoPath)
    const headSha = await resolveRepoHeadSha(target.repoPath)
    const beforeRepo = beforeByRepo.get(repoRealpath)
    const afterDirty = await listDirtyFilePaths(target.repoPath)
    if (!afterDirty) return

    // Clear files that became clean during this turn.
    if (beforeRepo) {
      const cleaned: string[] = []
      for (const prevPath of beforeRepo.dirtyFiles.keys()) {
        if (!afterDirty.has(prevPath)) cleaned.push(prevPath)
      }
      if (cleaned.length > 0) clearFileAttributions(db, repoRealpath, cleaned)
    }

    let processed = 0
    for (const filePath of afterDirty) {
      if (processed++ >= MAX_SNAPSHOT_FILES) break
      const afterText = await readSmallTextFile(resolve(target.repoPath, filePath))
      let beforeText: string | null = null
      if (beforeRepo?.dirtyFiles.has(filePath)) {
        beforeText = beforeRepo.dirtyFiles.get(filePath) ?? null
      } else if (headSha !== 'UNBORN') {
        beforeText = await runGitReadOnly(target.repoPath, ['show', `${headSha}:${filePath}`])
      }

      if (beforeText === afterText) continue
      const diff = computeEditedLineDiff(beforeText, afterText)
      if (diff.ranges.length === 0) continue

      upsertFileAttributionRanges(db, {
        projectId: context.project.id,
        repoRealpath,
        filePath,
        headSha,
        authorKind: 'agent',
        agentId: context.agentId,
        threadId: context.thread.id,
        messageId: context.messageId,
        newRanges: diff.ranges,
        remapExisting: (existing) => remapRangesWithLineMap(existing, diff.remapLine)
      })
    }
  })
}

export async function recordHumanFileSaveAttribution(
  db: DatabaseSync,
  context: {
    readonly projectId: string
    readonly threadId: string | null
    readonly canonicalFilePath: string
    readonly beforeContent: string
    readonly afterContent: string
  }
): Promise<void> {
  if (context.beforeContent === context.afterContent) return
  const rawTop = (
    await runGitReadOnly(dirname(context.canonicalFilePath), ['rev-parse', '--show-toplevel'])
  )?.trim()
  if (!rawTop) return
  const repoRealpath = await resolveRepoRealpath(rawTop)
  const rel = relative(repoRealpath, context.canonicalFilePath)
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return
  const filePath = rel.replace(/\\/g, '/')
  const headSha = await resolveRepoHeadSha(repoRealpath)
  const diff = computeEditedLineDiff(context.beforeContent, context.afterContent)
  if (diff.ranges.length === 0) return

  upsertFileAttributionRanges(db, {
    projectId: context.projectId,
    repoRealpath,
    filePath,
    headSha,
    authorKind: 'human',
    agentId: null,
    threadId: context.threadId,
    messageId: null,
    newRanges: diff.ranges,
    remapExisting: (existing) => remapRangesWithLineMap(existing, diff.remapLine)
  })
}
