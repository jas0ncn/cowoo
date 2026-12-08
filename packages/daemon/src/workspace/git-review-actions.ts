import type {
  GitCommitInput,
  GitCommitResponse,
  GitDiscardFilesInput,
  GitStageFilesInput,
  Project,
  Thread,
  ThreadGitStatusResponse
} from '@cowoo/shared'
import { rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { clearFileAttributions, clearRepoAttributions } from './git-change-attribution-store.js'
import { resolveRepoRealpath } from './git-change-attribution-tracker.js'
import {
  findTargetRepo,
  mapSingleStatusCode,
  normalizeAndValidateRepoPath,
  runGitChecked,
  runGitReadOnly,
  withGitMutation
} from './git-command-runner.js'
import { collectThreadGitStatus } from './thread-git-review.js'

async function resolveRenameOriginalPaths(
  repoPath: string,
  targetPaths: readonly string[]
): Promise<string[]> {
  const requested = new Set(targetPaths)
  const extraPaths: string[] = []
  const raw = (await runGitReadOnly(repoPath, ['status', '--porcelain=v1', '-z', '-uall'])) ?? ''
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
  const target = await findTargetRepo(project, thread, input.repoId)
  await withGitMutation(await resolveRepoRealpath(target.repoPath), async () => {
    if (input.all) {
      await runGitChecked(target.repoPath, ['add', '-A'])
    } else {
      const safePaths = (input.paths ?? []).map((p) =>
        normalizeAndValidateRepoPath(target.repoPath, p)
      )
      await runGitChecked(target.repoPath, ['add', '--', ...safePaths])
    }
  })
  return collectThreadGitStatus(project, thread, db)
}

export async function unstageThreadGitFiles(
  project: Project,
  thread: Thread,
  input: GitStageFilesInput,
  db?: DatabaseSync
): Promise<ThreadGitStatusResponse> {
  const target = await findTargetRepo(project, thread, input.repoId)
  await withGitMutation(await resolveRepoRealpath(target.repoPath), async () => {
    const hasHead =
      (await runGitReadOnly(target.repoPath, ['rev-parse', '--verify', 'HEAD'])) !== null
    if (input.all) {
      await runGitChecked(
        target.repoPath,
        hasHead ? ['reset', 'HEAD'] : ['rm', '-r', '--cached', '--ignore-unmatch', '.']
      )
    } else {
      const safePaths = (input.paths ?? []).map((p) =>
        normalizeAndValidateRepoPath(target.repoPath, p)
      )
      // Unstage both destination and original path when unstaging a staged rename.
      const expandedPaths = [
        ...safePaths,
        ...(await resolveRenameOriginalPaths(target.repoPath, safePaths))
      ]
      await runGitChecked(
        target.repoPath,
        hasHead
          ? ['reset', 'HEAD', '--', ...expandedPaths]
          : ['rm', '--cached', '--ignore-unmatch', '--', ...expandedPaths]
      )
    }
  })
  return collectThreadGitStatus(project, thread, db)
}

export async function discardThreadGitFiles(
  project: Project,
  thread: Thread,
  input: GitDiscardFilesInput,
  db?: DatabaseSync
): Promise<ThreadGitStatusResponse> {
  const target = await findTargetRepo(project, thread, input.repoId)
  await withGitMutation(await resolveRepoRealpath(target.repoPath), async () => {
    // Pre-validate every path before mutating any file on disk.
    const safePaths = input.paths.map((rawPath) =>
      normalizeAndValidateRepoPath(target.repoPath, rawPath)
    )
    const raw = await runGitChecked(target.repoPath, [
      'status',
      '--porcelain=v1',
      '-z',
      '-uall',
      '--',
      ...safePaths
    ])
    const entries = raw.split('\0')
    const statusByPath = new Map<string, string>()
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!
      if (entry.length < 4) continue
      const code = entry.slice(0, 2)
      statusByPath.set(entry.slice(3), code)
      if (/[RC]/.test(code)) i++
    }
    const trackedPaths = new Set<string>()
    const untrackedPaths = new Set<string>()
    for (const safePath of safePaths) {
      let matched = false
      for (const [path, status] of statusByPath) {
        if (path !== safePath && !path.startsWith(`${safePath}/`)) continue
        matched = true
        if (status === '??') untrackedPaths.add(path)
        else trackedPaths.add(path)
      }
      if (!matched) trackedPaths.add(safePath)
    }
    for (const path of untrackedPaths) {
      const validated = normalizeAndValidateRepoPath(target.repoPath, path)
      await rm(resolve(target.repoPath, validated), { recursive: true, force: true })
    }
    if (trackedPaths.size > 0) {
      await runGitChecked(target.repoPath, ['checkout', '--', ...trackedPaths])
    }
    if (db)
      clearFileAttributions(db, await resolveRepoRealpath(target.repoPath), [
        ...trackedPaths,
        ...untrackedPaths
      ])
  })
  return collectThreadGitStatus(project, thread, db)
}

export async function commitThreadGitRepo(
  project: Project,
  thread: Thread,
  input: GitCommitInput,
  db?: DatabaseSync
): Promise<GitCommitResponse> {
  const target = await findTargetRepo(project, thread, input.repoId)
  const commitHash = await withGitMutation(await resolveRepoRealpath(target.repoPath), async () => {
    await runGitChecked(target.repoPath, ['commit', '-m', input.message])
    const commitHash =
      (await runGitReadOnly(target.repoPath, ['rev-parse', '--short', 'HEAD']))?.trim() || 'HEAD'
    if (db) clearRepoAttributions(db, await resolveRepoRealpath(target.repoPath))
    return commitHash
  })
  return {
    repoId: target.repoId,
    commitHash,
    status: await collectThreadGitStatus(project, thread, db)
  }
}

export { mapSingleStatusCode }
