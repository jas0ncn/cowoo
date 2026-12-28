import type {
  GitFileStatus,
  GitRepoActivitySummary,
  Project,
  Thread,
  ThreadGitCommitDetailResponse,
  ThreadGitCommitFileDiffResponse,
  ThreadGitCommitsResponse,
  ThreadGitRepoActivityResponse
} from '@cowoo/shared'
import { access } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  findTargetRepo,
  normalizeAndValidateRepoPath,
  runGitReadOnly
} from './git-command-runner.js'
import {
  COMMIT_LOG_FORMAT,
  FIELD_SEP,
  RECORD_SEP,
  assertValidSha,
  assertWithinScope,
  commitDiffRangeArgs,
  enrichMergeCommitShortstats,
  parseCommitLogRecords,
  parseFirstParentSha,
  parseNameStatusZ,
  parseNumstatZ,
  resolveAheadShas,
  scopePathArgs,
  truncatePatch
} from './git-commit-parsers.js'
import { resolveThreadGitTargets, type DiscoveredGitRepo } from './git-repo-discovery.js'

const MAX_COMMIT_FILES = 400
const MAX_SEARCH_POOL = 300
const SUMMARY_CONCURRENCY = 6
const SUMMARY_TIMEOUT_MS = 2_000

async function readSingleRepoActivity(target: DiscoveredGitRepo): Promise<GitRepoActivitySummary> {
  const empty: GitRepoActivitySummary = {
    repoId: target.repoId,
    lastCommitSha: null,
    lastCommitShortSha: null,
    lastCommitSubject: null,
    lastCommitAt: null
  }
  const exists = await access(target.repoPath).then(
    () => true,
    () => false
  )
  if (!exists) return empty
  const raw = await runGitReadOnly(
    target.repoPath,
    [
      'log',
      '-1',
      `--format=%H${FIELD_SEP}%h${FIELD_SEP}%ct${FIELD_SEP}%s`,
      ...scopePathArgs(target)
    ],
    256 * 1024,
    SUMMARY_TIMEOUT_MS
  )
  if (!raw || !raw.trim()) return empty
  const [sha, shortSha, ct, ...rest] = raw.trim().split(FIELD_SEP)
  if (!sha) return empty
  const epochSec = Number.parseInt(ct ?? '0', 10)
  return {
    repoId: target.repoId,
    lastCommitSha: sha,
    lastCommitShortSha: shortSha || sha.slice(0, 7),
    lastCommitSubject: rest.join(FIELD_SEP) || '',
    lastCommitAt: Number.isFinite(epochSec) && epochSec > 0 ? epochSec * 1000 : null
  }
}

export async function collectThreadGitRepoActivity(
  project: Project,
  thread: Thread
): Promise<ThreadGitRepoActivityResponse> {
  const targets = await resolveThreadGitTargets(project, thread)
  const repos: GitRepoActivitySummary[] = []
  for (let i = 0; i < targets.length; i += SUMMARY_CONCURRENCY) {
    const batch = targets.slice(i, i + SUMMARY_CONCURRENCY)
    repos.push(...(await Promise.all(batch.map(readSingleRepoActivity))))
  }
  return { threadId: thread.id, repos }
}

export async function collectThreadGitCommits(
  project: Project,
  thread: Thread,
  params: {
    readonly repoId: string
    readonly cursor?: string
    readonly limit?: number
    readonly q?: string
  }
): Promise<ThreadGitCommitsResponse> {
  const target = await findTargetRepo(project, thread, params.repoId)
  const limit = Math.max(1, Math.min(50, params.limit ?? 20))
  const parsedOffset = params.cursor ? Number.parseInt(params.cursor, 10) : 0
  const offset = Number.isFinite(parsedOffset) && parsedOffset > 0 ? parsedOffset : 0
  const query = params.q?.trim().toLowerCase() ?? ''

  const branchRaw = (
    await runGitReadOnly(target.repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'])
  )?.trim()
  const branch = branchRaw && branchRaw.length > 0 ? branchRaw : target.fallbackBranch

  const headCheck = await runGitReadOnly(target.repoPath, ['rev-parse', '--verify', '-q', 'HEAD'])
  if (!headCheck?.trim()) {
    return {
      threadId: thread.id,
      repoId: target.repoId,
      repoName: target.repoName,
      branch,
      aheadCount: 0,
      commits: [],
      hasMore: false,
      nextCursor: null
    }
  }

  const aheadShas = await resolveAheadShas(target.repoPath, branch)
  const pathArgs = scopePathArgs(target)

  if (query) {
    const raw = await runGitReadOnly(target.repoPath, [
      'log',
      '-n',
      String(MAX_SEARCH_POOL),
      '--shortstat',
      `--format=${COMMIT_LOG_FORMAT}`,
      ...pathArgs
    ])
    const all = raw ? parseCommitLogRecords(raw, aheadShas) : []
    const matched = all.filter(
      (c) =>
        c.subject.toLowerCase().includes(query) ||
        (c.body?.toLowerCase().includes(query) ?? false) ||
        c.shortSha.toLowerCase().includes(query) ||
        c.sha.toLowerCase().includes(query) ||
        c.authorName.toLowerCase().includes(query)
    )
    const page = await enrichMergeCommitShortstats(
      target.repoPath,
      matched.slice(offset, offset + limit),
      pathArgs
    )
    const hasMore = offset + limit < matched.length
    return {
      threadId: thread.id,
      repoId: target.repoId,
      repoName: target.repoName,
      branch,
      aheadCount: aheadShas.size,
      commits: page,
      hasMore,
      nextCursor: hasMore ? String(offset + page.length) : null
    }
  }

  const raw = await runGitReadOnly(target.repoPath, [
    'log',
    '-n',
    String(limit + 1),
    `--skip=${offset}`,
    '--shortstat',
    `--format=${COMMIT_LOG_FORMAT}`,
    ...pathArgs
  ])
  const parsed = raw ? parseCommitLogRecords(raw, aheadShas) : []
  const hasMore = parsed.length > limit
  const commits = await enrichMergeCommitShortstats(
    target.repoPath,
    hasMore ? parsed.slice(0, limit) : parsed,
    pathArgs
  )
  return {
    threadId: thread.id,
    repoId: target.repoId,
    repoName: target.repoName,
    branch,
    aheadCount: aheadShas.size,
    commits,
    hasMore,
    nextCursor: hasMore ? String(offset + commits.length) : null
  }
}

export async function collectThreadGitCommitDetail(
  project: Project,
  thread: Thread,
  params: { readonly repoId: string; readonly sha: string }
): Promise<ThreadGitCommitDetailResponse> {
  const target = await findTargetRepo(project, thread, params.repoId)
  const sha = assertValidSha(params.sha)
  const metaRaw = await runGitReadOnly(target.repoPath, [
    'show',
    '-s',
    `--format=${COMMIT_LOG_FORMAT}`,
    sha
  ])
  if (!metaRaw?.trim()) {
    throw new Error(`Commit "${sha}" not found in repository "${target.repoName}".`)
  }
  const branchRaw = (
    await runGitReadOnly(target.repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'])
  )?.trim()
  const aheadShas = await resolveAheadShas(target.repoPath, branchRaw || target.fallbackBranch)
  const [commit] = parseCommitLogRecords(metaRaw, aheadShas)
  if (!commit) {
    throw new Error(`Commit "${sha}" metadata could not be parsed.`)
  }

  const firstRecord = metaRaw.split(RECORD_SEP).find((r) => r.trim().length > 0) ?? ''
  const firstParentSha = parseFirstParentSha(firstRecord.split(FIELD_SEP)[2])
  const rangeArgs = commitDiffRangeArgs(sha, firstParentSha)
  const pathArgs = scopePathArgs(target)
  const [nameStatusRaw, numstatRaw] = await Promise.all([
    runGitReadOnly(target.repoPath, [
      'diff-tree',
      '--no-commit-id',
      '-r',
      '--name-status',
      '-z',
      '-M',
      ...rangeArgs,
      ...pathArgs
    ]),
    runGitReadOnly(target.repoPath, [
      'diff-tree',
      '--no-commit-id',
      '-r',
      '--numstat',
      '-z',
      '-M',
      ...rangeArgs,
      ...pathArgs
    ])
  ])

  const statsMap = parseNumstatZ(numstatRaw)
  const allFiles = nameStatusRaw ? parseNameStatusZ(nameStatusRaw, statsMap) : []
  const truncated = allFiles.length > MAX_COMMIT_FILES
  const files = truncated ? allFiles.slice(0, MAX_COMMIT_FILES) : allFiles
  let totalAdditions = 0
  let totalDeletions = 0
  for (const file of allFiles) {
    totalAdditions += file.additions
    totalDeletions += file.deletions
  }

  return {
    threadId: thread.id,
    repoId: target.repoId,
    repoName: target.repoName,
    workspacePrefix: target.workspacePrefix,
    commit: {
      ...commit,
      filesChanged: allFiles.length,
      additions: totalAdditions,
      deletions: totalDeletions
    },
    totalFiles: allFiles.length,
    truncated,
    totalAdditions,
    totalDeletions,
    files
  }
}

export async function collectThreadGitCommitFileDiff(
  project: Project,
  thread: Thread,
  params: {
    readonly repoId: string
    readonly sha: string
    readonly path: string
    readonly originalPath?: string
  }
): Promise<ThreadGitCommitFileDiffResponse> {
  const target = await findTargetRepo(project, thread, params.repoId)
  const sha = assertValidSha(params.sha)
  const filePath = normalizeAndValidateRepoPath(target.repoPath, params.path)
  assertWithinScope(target, filePath)
  const originalPath = params.originalPath
    ? normalizeAndValidateRepoPath(target.repoPath, params.originalPath)
    : undefined
  if (originalPath) assertWithinScope(target, originalPath)

  const metaRaw = await runGitReadOnly(target.repoPath, [
    'show',
    '-s',
    `--format=%H${FIELD_SEP}%h${FIELD_SEP}%P${FIELD_SEP}%an${FIELD_SEP}%s`,
    sha
  ])
  if (!metaRaw?.trim()) {
    throw new Error(`Commit "${sha}" not found in repository "${target.repoName}".`)
  }
  const [fullSha, shortSha, parentsRaw, authorName, ...subjectParts] = metaRaw
    .trim()
    .split(FIELD_SEP)
  const rangeArgs = commitDiffRangeArgs(sha, parseFirstParentSha(parentsRaw))
  const pathSpec = originalPath && originalPath !== filePath ? [originalPath, filePath] : [filePath]

  const [nameStatusRaw, rawPatch] = await Promise.all([
    runGitReadOnly(target.repoPath, [
      'diff-tree',
      '--no-commit-id',
      '-r',
      '--name-status',
      '-z',
      '-M',
      ...rangeArgs,
      '--',
      ...pathSpec
    ]),
    runGitReadOnly(target.repoPath, [
      'diff-tree',
      '--no-commit-id',
      '-p',
      '--no-color',
      '-U3',
      '-M',
      ...rangeArgs,
      '--',
      ...pathSpec
    ])
  ])

  const parsedFiles = nameStatusRaw ? parseNameStatusZ(nameStatusRaw, new Map()) : []
  const matched = parsedFiles.find((f) => f.path === filePath) ?? parsedFiles[0]
  const status: GitFileStatus = matched?.status ?? 'modified'
  const { patch, truncated, isBinary, additions, deletions } = truncatePatch(rawPatch ?? '')
  const currentFileExists = await access(resolve(target.repoPath, filePath)).then(
    () => true,
    () => false
  )

  return {
    repoId: target.repoId,
    repoName: target.repoName,
    commitSha: fullSha || sha,
    commitShortSha: shortSha || sha.slice(0, 7),
    commitSubject: subjectParts.join(FIELD_SEP) || '',
    commitAuthorName: authorName || '',
    path: filePath,
    ...(matched?.originalPath || originalPath
      ? { originalPath: matched?.originalPath ?? originalPath }
      : {}),
    status,
    additions,
    deletions,
    patch,
    truncated,
    isBinary,
    workspaceFilePath: `${target.workspacePrefix}/${filePath}`,
    currentFileExists
  }
}
