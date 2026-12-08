import type {
  GitCommitInput,
  GitCommitResponse,
  GitDiscardFilesInput,
  GitStageFilesInput,
  Project,
  Thread,
  ThreadGitStatusResponse
} from '@cowoo/shared'
import { rmSync } from 'node:fs'
import { resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { clearFileAttributions, clearRepoAttributions } from './git-change-attribution-store.js'
import { resolveRepoRealpath } from './git-change-attribution-tracker.js'
import {
  findTargetRepo,
  mapSingleStatusCode,
  normalizeAndValidateRepoPath,
  runGitChecked,
  runGitSafe
} from './git-command-runner.js'
import { collectThreadGitStatus } from './thread-git-review.js'

function isUntrackedFile(repoPath: string, filePath: string): boolean {
  const raw =
    runGitSafe(repoPath, ['status', '--porcelain=v1', '-z', '-uall', '--', filePath]) ?? ''
  const first = raw.split('\0')[0]
  if (!first || first.length < 4) return false
  return first[0] === '?' && first[1] === '?'
}

function resolveRenameOriginalPaths(repoPath: string, targetPaths: readonly string[]): string[] {
  const requested = new Set(targetPaths)
  const extraPaths: string[] = []
  const raw = runGitSafe(repoPath, ['status', '--porcelain=v1', '-z', '-uall']) ?? ''
  const tokens = raw.split('\0')

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (!token || token.length < 4) continue
    const x = token[0] ?? ' '
    const y = token[1] ?? ' '
    const destPath = token.slice(3)
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      const origPath = tokens[i + 1]
      i += 1
      if (x === 'R' && origPath && requested.has(destPath) && !requested.has(origPath)) {
        extraPaths.push(normalizeAndValidateRepoPath(repoPath, origPath))
      }
    }
  }

  return extraPaths
}

export async function stageThreadGitFiles(
  project: Project,
  thread: Thread,
  input: GitStageFilesInput,
  db?: DatabaseSync
): Promise<ThreadGitStatusResponse> {
  const target = findTargetRepo(project, thread, input.repoId)
  if (input.all) {
    runGitChecked(target.repoPath, ['add', '-A'])
  } else {
    const safePaths = (input.paths ?? []).map((p) =>
      normalizeAndValidateRepoPath(target.repoPath, p)
    )
    runGitChecked(target.repoPath, ['add', '--', ...safePaths])
  }
  return collectThreadGitStatus(project, thread, db)
}

export async function unstageThreadGitFiles(
  project: Project,
  thread: Thread,
  input: GitStageFilesInput,
  db?: DatabaseSync
): Promise<ThreadGitStatusResponse> {
  const target = findTargetRepo(project, thread, input.repoId)
  const hasHead = runGitSafe(target.repoPath, ['rev-parse', '--verify', 'HEAD']) !== null
  if (input.all) {
    runGitChecked(
      target.repoPath,
      hasHead ? ['reset', 'HEAD'] : ['rm', '-r', '--cached', '--ignore-unmatch', '.']
    )
  } else {
    const safePaths = (input.paths ?? []).map((p) =>
      normalizeAndValidateRepoPath(target.repoPath, p)
    )
    // Unstage both destination and original path when unstaging a staged rename.
    const expandedPaths = [...safePaths, ...resolveRenameOriginalPaths(target.repoPath, safePaths)]
    runGitChecked(
      target.repoPath,
      hasHead
        ? ['reset', 'HEAD', '--', ...expandedPaths]
        : ['rm', '--cached', '--ignore-unmatch', '--', ...expandedPaths]
    )
  }
  return collectThreadGitStatus(project, thread, db)
}

export async function discardThreadGitFiles(
  project: Project,
  thread: Thread,
  input: GitDiscardFilesInput,
  db?: DatabaseSync
): Promise<ThreadGitStatusResponse> {
  const target = findTargetRepo(project, thread, input.repoId)
  // Pre-validate every path before mutating any file on disk.
  const safePaths = input.paths.map((rawPath) =>
    normalizeAndValidateRepoPath(target.repoPath, rawPath)
  )
  const untrackedPaths: string[] = []
  const trackedPaths: string[] = []
  for (const safePath of safePaths) {
    if (isUntrackedFile(target.repoPath, safePath)) {
      untrackedPaths.push(safePath)
    } else {
      trackedPaths.push(safePath)
    }
  }
  for (const safePath of untrackedPaths) {
    rmSync(resolve(target.repoPath, safePath), { recursive: true, force: true })
  }
  if (trackedPaths.length > 0) {
    runGitChecked(target.repoPath, ['checkout', '--', ...trackedPaths])
  }
  if (db) clearFileAttributions(db, resolveRepoRealpath(target.repoPath), safePaths)
  return collectThreadGitStatus(project, thread, db)
}

export async function commitThreadGitRepo(
  project: Project,
  thread: Thread,
  input: GitCommitInput,
  db?: DatabaseSync
): Promise<GitCommitResponse> {
  const target = findTargetRepo(project, thread, input.repoId)
  runGitChecked(target.repoPath, ['commit', '-m', input.message])
  const commitHash = runGitSafe(target.repoPath, ['rev-parse', '--short', 'HEAD'])?.trim() || 'HEAD'
  if (db) clearRepoAttributions(db, resolveRepoRealpath(target.repoPath))
  return {
    repoId: target.repoId,
    commitHash,
    status: await collectThreadGitStatus(project, thread, db)
  }
}

export { mapSingleStatusCode }
