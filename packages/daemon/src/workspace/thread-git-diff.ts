import type {
  GitDiffFile,
  GitFileStatus,
  Project,
  RepoGitDiff,
  Thread,
  ThreadGitDiffResponse
} from '@cowoo/shared'
import { constants } from 'node:fs'
import { access, lstat, open, readlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { runGitReadOnly } from './git-command-runner.js'
import { mapGitRepos, resolveThreadGitTargets } from './git-repo-discovery.js'

const MAX_FILES_PER_REPO = 200
const MAX_PATCH_BYTES = 64 * 1024

interface RepoTarget {
  readonly repoName: string
  readonly repoPath: string
  readonly fallbackBranch: string | null
}

async function resolveBranch(repoPath: string, fallback: string | null): Promise<string | null> {
  const out = await runGitReadOnly(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const trimmed = out?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : fallback
}

function mapPorcelainStatus(code: string): GitFileStatus {
  if (code === '??') return 'untracked'
  if (code.includes('R')) return 'renamed'
  if (code.includes('D')) return 'deleted'
  if (code.includes('A')) return 'added'
  return 'modified'
}

interface PorcelainEntry {
  readonly status: GitFileStatus
  readonly filePath: string
}

function parsePorcelainZ(raw: string): PorcelainEntry[] {
  const tokens = raw.split('\0')
  const entries: PorcelainEntry[] = []

  for (let i = 0; i < tokens.length && entries.length < MAX_FILES_PER_REPO; i++) {
    const token = tokens[i]
    if (!token || token.length < 4) {
      continue
    }
    const xy = token.slice(0, 2)
    const filePath = token.slice(3)
    if (!filePath) {
      continue
    }
    entries.push({ status: mapPorcelainStatus(xy), filePath })
    // Rename/copy entries are followed by an extra NUL-terminated source path token.
    if (xy.includes('R') || xy.includes('C')) {
      i += 1
    }
  }
  return entries
}

function countDiffLines(patch: string): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) {
      additions += 1
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      deletions += 1
    }
  }
  return { additions, deletions }
}

function truncatePatch(raw: string): { patch: string; truncated: boolean } {
  if (raw.length <= MAX_PATCH_BYTES) {
    return { patch: raw, truncated: false }
  }
  return {
    patch: `${raw.slice(0, MAX_PATCH_BYTES)}\n... [diff truncated at 64 KB]`,
    truncated: true
  }
}

async function buildUntrackedFilePatch(
  repoPath: string,
  filePath: string
): Promise<{ patch: string; additions: number; truncated: boolean }> {
  const fullPath = resolve(repoPath, filePath)
  try {
    const stats = await lstat(fullPath)
    if (stats.isSymbolicLink()) {
      const linkTarget = await readlink(fullPath)
      return {
        patch: `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,1 @@\n+${linkTarget}`,
        additions: 1,
        truncated: false
      }
    }
    if (!stats.isFile()) {
      return { patch: `Binary or directory: ${filePath}`, additions: 0, truncated: false }
    }
    const bytesToRead = Math.min(stats.size, MAX_PATCH_BYTES)
    const buf = Buffer.alloc(bytesToRead)
    const fd = await open(
      fullPath,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    try {
      await fd.read(buf, 0, bytesToRead, 0)
    } finally {
      await fd.close()
    }
    if (buf.includes(0)) {
      return {
        patch: `Binary file ${filePath} (${stats.size} bytes)`,
        additions: 0,
        truncated: false
      }
    }
    const text = buf.toString('utf8')
    const lines = text.length === 0 ? [] : text.replace(/\n$/, '').split('\n')
    const header = `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${lines.length} @@`
    const body = lines.map((line) => `+${line}`).join('\n')
    const truncated = stats.size > MAX_PATCH_BYTES
    const suffix = truncated ? '\n... [file preview truncated at 64 KB]' : ''
    return {
      patch: body ? `${header}\n${body}${suffix}` : header,
      additions: lines.length,
      truncated
    }
  } catch {
    return { patch: `Unable to read untracked file: ${filePath}`, additions: 0, truncated: false }
  }
}

async function collectRepoDiff(target: RepoTarget): Promise<RepoGitDiff> {
  if (
    !(await access(target.repoPath).then(
      () => true,
      () => false
    ))
  ) {
    return {
      repoName: target.repoName,
      repoPath: target.repoPath,
      branch: target.fallbackBranch,
      files: []
    }
  }
  const branch = await resolveBranch(target.repoPath, target.fallbackBranch)
  const porcelain = await runGitReadOnly(target.repoPath, [
    'status',
    '--porcelain=v1',
    '-z',
    '-uall'
  ])
  if (!porcelain) {
    return { repoName: target.repoName, repoPath: target.repoPath, branch, files: [] }
  }
  const hasHead =
    (await runGitReadOnly(target.repoPath, ['rev-parse', '--verify', 'HEAD'])) !== null
  const entries = parsePorcelainZ(porcelain)
  const files: GitDiffFile[] = []

  for (const entry of entries) {
    if (entry.status === 'untracked') {
      const preview = await buildUntrackedFilePatch(target.repoPath, entry.filePath)
      files.push({
        path: entry.filePath,
        status: 'untracked',
        additions: preview.additions,
        deletions: 0,
        patch: preview.patch,
        truncated: preview.truncated
      })
      continue
    }

    const diffArgs = hasHead
      ? ['diff', 'HEAD', '--no-color', '--', entry.filePath]
      : ['diff', '--cached', '--no-color', '--', entry.filePath]
    const rawPatch = (await runGitReadOnly(target.repoPath, diffArgs, 4 * 1024 * 1024)) ?? ''
    const { patch, truncated } = truncatePatch(rawPatch)
    const { additions, deletions } = countDiffLines(patch)
    files.push({
      path: entry.filePath,
      status: entry.status,
      additions,
      deletions,
      patch,
      truncated
    })
  }

  return { repoName: target.repoName, repoPath: target.repoPath, branch, files }
}

export async function collectThreadGitDiff(
  project: Project,
  thread: Thread
): Promise<ThreadGitDiffResponse> {
  const repos = await mapGitRepos(await resolveThreadGitTargets(project, thread), collectRepoDiff)
  const totalFiles = repos.reduce((sum, repo) => sum + repo.files.length, 0)

  return {
    threadId: thread.id,
    workspaceMode: thread.workspaceMode,
    totalFiles,
    repos
  }
}
