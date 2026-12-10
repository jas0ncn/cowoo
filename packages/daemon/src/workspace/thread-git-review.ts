import type {
  GitChangeSection,
  GitFileStatus,
  GitStatusFile,
  Project,
  RepoGitStatus,
  Thread,
  ThreadGitFileDiffResponse,
  ThreadGitStatusResponse
} from '@cowoo/shared'
import { access } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import {
  listFileLineAttributions,
  listRepoAttributionSummaries,
  pruneRepoAttributions
} from './git-change-attribution-store.js'
import { resolveRepoHeadSha, resolveRepoRealpath } from './git-change-attribution-tracker.js'
import {
  findTargetRepo,
  mapSingleStatusCode,
  normalizeAndValidateRepoPath,
  runGitReadOnly
} from './git-command-runner.js'
import {
  mapGitRepos,
  resolveThreadGitTargets,
  type DiscoveredGitRepo
} from './git-repo-discovery.js'
import { buildUntrackedPreview } from './git-untracked-preview.js'

export {
  commitThreadGitRepo,
  discardThreadGitFiles,
  stageThreadGitFiles,
  unstageThreadGitFiles
} from './git-review-actions.js'

const MAX_FILES_PER_SECTION = 400
const MAX_PATCH_BYTES = 128 * 1024

async function resolveBranchAndSync(
  repoPath: string,
  fallbackBranch: string | null
): Promise<{ branch: string | null; ahead: number; behind: number }> {
  const branchRaw = (await runGitReadOnly(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD']))?.trim()
  const branch = branchRaw && branchRaw.length > 0 ? branchRaw : fallbackBranch
  const countRaw = (
    await runGitReadOnly(repoPath, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD'])
  )?.trim()
  if (!countRaw) {
    return { branch, ahead: 0, behind: 0 }
  }
  const [behindText, aheadText] = countRaw.split(/\s+/)
  const behind = Number.parseInt(behindText ?? '0', 10)
  const ahead = Number.parseInt(aheadText ?? '0', 10)
  return {
    branch,
    ahead: Number.isFinite(ahead) && ahead > 0 ? ahead : 0,
    behind: Number.isFinite(behind) && behind > 0 ? behind : 0
  }
}

function parseNumstatZ(raw: string | null): Map<string, { additions: number; deletions: number }> {
  const map = new Map<string, { additions: number; deletions: number }>()
  if (!raw) return map
  const tokens = raw.split('\0')
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (!token) continue
    const parts = token.split('\t')
    if (parts.length < 3) continue
    const adds = Number.parseInt(parts[0] ?? '0', 10)
    const dels = Number.parseInt(parts[1] ?? '0', 10)
    let filePath = parts.slice(2).join('\t')
    // For renames in `git diff --numstat -z`, the path field is empty and followed by old\0new\0.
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

function parsePorcelainStatus(
  raw: string,
  stagedStats: Map<string, { additions: number; deletions: number }>,
  unstagedStats: Map<string, { additions: number; deletions: number }>
): { staged: GitStatusFile[]; unstaged: GitStatusFile[] } {
  const tokens = raw.split('\0')
  const staged: GitStatusFile[] = []
  const unstaged: GitStatusFile[] = []

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (!token || token.length < 4) continue
    const x = token[0] ?? ' '
    const y = token[1] ?? ' '
    const filePath = token.slice(3)
    if (!filePath) continue

    let originalPath: string | undefined
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      originalPath = tokens[i + 1] || undefined
      i += 1
    }

    if (x === '?' && y === '?') {
      if (unstaged.length < MAX_FILES_PER_SECTION) {
        unstaged.push({
          path: filePath,
          status: 'untracked',
          section: 'unstaged',
          additions: 0,
          deletions: 0
        })
      }
      continue
    }

    if (x !== ' ' && x !== '?' && staged.length < MAX_FILES_PER_SECTION) {
      const counts = stagedStats.get(filePath)
      staged.push({
        path: filePath,
        ...(originalPath ? { originalPath } : {}),
        status: mapSingleStatusCode(x),
        section: 'staged',
        additions: counts?.additions ?? 0,
        deletions: counts?.deletions ?? 0
      })
    }

    if (y !== ' ' && y !== '?' && unstaged.length < MAX_FILES_PER_SECTION) {
      const counts = unstagedStats.get(filePath)
      unstaged.push({
        path: filePath,
        ...(originalPath ? { originalPath } : {}),
        status: mapSingleStatusCode(y),
        section: 'unstaged',
        additions: counts?.additions ?? 0,
        deletions: counts?.deletions ?? 0
      })
    }
  }

  return { staged, unstaged }
}

async function collectRepoStatus(
  target: DiscoveredGitRepo,
  db?: DatabaseSync
): Promise<RepoGitStatus> {
  if (
    !(await access(target.repoPath).then(
      () => true,
      () => false
    ))
  ) {
    return {
      repoId: target.repoId,
      repoName: target.repoName,
      repoPath: target.repoPath,
      workspacePrefix: target.workspacePrefix,
      branch: target.fallbackBranch,
      ahead: 0,
      behind: 0,
      staged: [],
      unstaged: []
    }
  }

  const statusStartedAt = Date.now()
  const { repoPath } = target
  const { branch, ahead, behind } = await resolveBranchAndSync(repoPath, target.fallbackBranch)
  const repoRealpath = db ? await resolveRepoRealpath(repoPath) : ''
  const headSha = db
    ? (await runGitReadOnly(repoPath, ['rev-parse', '--verify', 'HEAD']))?.trim() || 'UNBORN'
    : ''
  const porcelain = await runGitReadOnly(repoPath, ['status', '--porcelain=v1', '-z', '-uall'])
  if (!porcelain) {
    if (db && porcelain !== null) {
      pruneRepoAttributions(db, repoRealpath, headSha, new Set(), statusStartedAt)
    }
    return {
      repoId: target.repoId,
      repoName: target.repoName,
      repoPath: target.repoPath,
      workspacePrefix: target.workspacePrefix,
      branch,
      ahead,
      behind,
      staged: [],
      unstaged: []
    }
  }

  const stagedStats = parseNumstatZ(
    await runGitReadOnly(repoPath, ['diff', '--cached', '--numstat', '-z'])
  )
  const unstagedStats = parseNumstatZ(await runGitReadOnly(repoPath, ['diff', '--numstat', '-z']))
  const parsed = parsePorcelainStatus(porcelain, stagedStats, unstagedStats)

  if (db) {
    // Prune against the repository's full dirty set before applying any thread subdirectory filter.
    const dirtyPaths = new Set([...parsed.staged, ...parsed.unstaged].map((f) => f.path))
    pruneRepoAttributions(db, repoRealpath, headSha, dirtyPaths, statusStartedAt)
    const attrsByFile = listRepoAttributionSummaries(db, repoRealpath, headSha)
    for (const file of [...parsed.staged, ...parsed.unstaged]) {
      const list = attrsByFile.get(file.path)
      if (list && list.length > 0) file.attributions = list
    }
  }

  const inScope = (filePath: string) =>
    !target.scopePathPrefix ||
    filePath === target.scopePathPrefix ||
    filePath.startsWith(`${target.scopePathPrefix}/`)
  const staged = parsed.staged.filter((f) => inScope(f.path))
  const unstaged = parsed.unstaged.filter((f) => inScope(f.path))

  return {
    repoId: target.repoId,
    repoName: target.repoName,
    repoPath: target.repoPath,
    workspacePrefix: target.workspacePrefix,
    branch,
    ahead,
    behind,
    staged,
    unstaged
  }
}

export async function collectThreadGitChangedPaths(
  project: Project,
  thread: Thread
): Promise<string[]> {
  const repos = await mapGitRepos(
    await resolveThreadGitTargets(project, thread),
    async (target) => {
      const raw = await runGitReadOnly(target.repoPath, ['status', '--porcelain=v1', '-z', '-uall'])
      const { staged, unstaged } = parsePorcelainStatus(raw ?? '', new Map(), new Map())
      const paths = [...staged, ...unstaged].flatMap(({ path, originalPath }) =>
        originalPath ? [path, originalPath] : [path]
      )
      const prefix = target.scopePathPrefix
      return paths
        .filter((path) => !prefix || path === prefix || path.startsWith(`${prefix}/`))
        .flatMap((path) => [path, `${target.workspacePrefix}/${path}`])
    }
  )
  return [...new Set(repos.flat())]
}

export async function collectThreadGitStatus(
  project: Project,
  thread: Thread,
  db?: DatabaseSync
): Promise<ThreadGitStatusResponse> {
  const repos = await mapGitRepos(await resolveThreadGitTargets(project, thread), (target) =>
    collectRepoStatus(target, db)
  )
  const totalStaged = repos.reduce((sum, repo) => sum + repo.staged.length, 0)
  const totalUnstaged = repos.reduce((sum, repo) => sum + repo.unstaged.length, 0)
  return {
    threadId: thread.id,
    workspaceMode: thread.workspaceMode,
    totalFiles: totalStaged + totalUnstaged,
    totalStaged,
    totalUnstaged,
    repos
  }
}

function countDiffLines(patch: string): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) additions += 1
    else if (line.startsWith('-') && !line.startsWith('---')) deletions += 1
  }
  return { additions, deletions }
}

async function detectFileStatus(
  repoPath: string,
  filePath: string,
  section: GitChangeSection
): Promise<GitFileStatus> {
  const raw =
    (await runGitReadOnly(repoPath, ['status', '--porcelain=v1', '-z', '-uall', '--', filePath])) ??
    ''
  const first = raw.split('\0')[0]
  if (!first || first.length < 4) return 'modified'
  const x = first[0] ?? ' '
  const y = first[1] ?? ' '
  if (x === '?' && y === '?') return 'untracked'
  return mapSingleStatusCode(section === 'staged' ? x : y)
}

export async function collectThreadGitFileDiff(
  project: Project,
  thread: Thread,
  query: { readonly repoId: string; readonly path: string; readonly section: GitChangeSection },
  db?: DatabaseSync
): Promise<ThreadGitFileDiffResponse> {
  const target = await findTargetRepo(project, thread, query.repoId)
  const filePath = normalizeAndValidateRepoPath(target.repoPath, query.path)
  const status = await detectFileStatus(target.repoPath, filePath, query.section)
  const relWithinScope =
    target.scopePathPrefix && filePath.startsWith(`${target.scopePathPrefix}/`)
      ? filePath.slice(target.scopePathPrefix.length + 1)
      : filePath
  const workspaceFilePath = `${target.workspacePrefix}/${relWithinScope}`
  const lineAttributions = db
    ? listFileLineAttributions(
        db,
        await resolveRepoRealpath(target.repoPath),
        filePath,
        await resolveRepoHeadSha(target.repoPath)
      )
    : undefined

  if (query.section === 'unstaged' && status === 'untracked') {
    const preview = await buildUntrackedPreview(target.repoPath, filePath, MAX_PATCH_BYTES)
    return {
      repoId: target.repoId,
      repoName: target.repoName,
      path: filePath,
      section: query.section,
      status,
      additions: preview.additions,
      deletions: 0,
      patch: preview.patch,
      truncated: preview.truncated,
      isBinary: preview.isBinary,
      workspaceFilePath,
      ...(lineAttributions?.length ? { lineAttributions } : {})
    }
  }

  const diffArgs =
    query.section === 'staged'
      ? ['diff', '--cached', '--no-color', '-U3', '--', filePath]
      : ['diff', '--no-color', '-U3', '--', filePath]
  const rawPatch = (await runGitReadOnly(target.repoPath, diffArgs)) ?? ''
  const isBinary =
    /^Binary files .+ differ$/m.test(rawPatch) || /^GIT binary patch$/m.test(rawPatch)
  const truncated = rawPatch.length > MAX_PATCH_BYTES
  const patch = isBinary ? '' : truncated ? rawPatch.slice(0, MAX_PATCH_BYTES) : rawPatch
  const { additions, deletions } = isBinary ? { additions: 0, deletions: 0 } : countDiffLines(patch)

  return {
    repoId: target.repoId,
    repoName: target.repoName,
    path: filePath,
    section: query.section,
    status,
    additions,
    deletions,
    patch,
    truncated,
    isBinary,
    workspaceFilePath,
    ...(lineAttributions?.length ? { lineAttributions } : {})
  }
}
