import { access, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { diagnosticErrorCode, type Project, type Thread, type WorktreeRef } from '@cowoo/shared'
import type { DaemonLogWriter } from '../server/daemon-log.js'
import { threadWorkspaceDir, type CowooPaths } from '../paths/cowoo-paths.js'
import { runGitChecked, runGitReadOnly } from './git-command-runner.js'
import { checkedWorktreePath, checkWorkspaceDirectory } from './workspace-mount.js'

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false
  )

export async function buildWorktreeBranchName(name: string): Promise<string> {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/^cowoo\//, '')
    .replace(/[^a-z0-9/_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[/-]+|[/-]+$/g, '')
  const branch = `cowoo/${slug}`
  try {
    await runGitChecked(process.cwd(), ['check-ref-format', '--branch', branch])
  } catch {
    throw new Error('Provide a valid Git branch name that describes the work.')
  }
  return branch
}

async function branchExists(repoPath: string, branch: string): Promise<boolean> {
  return (
    (await runGitReadOnly(repoPath, [
      'show-ref',
      '--verify',
      '--quiet',
      `refs/heads/${branch}`
    ])) !== null
  )
}

export async function provisionThreadWorktrees(
  paths: CowooPaths,
  project: Project,
  thread: Thread,
  input: { readonly repos: readonly string[]; readonly branchName: string },
  log?: DaemonLogWriter
): Promise<WorktreeRef[]> {
  const branch = await buildWorktreeBranchName(input.branchName)
  const workspaceRoot = threadWorkspaceDir(paths, thread.id)
  const existingByRepo = new Map(thread.worktrees.map((wt) => [wt.repoName, wt]))
  const reposByName = new Map(project.repos.map((repo) => [repo.name, repo]))
  const planned: { repoPath: string; repoName: string; targetDir: string }[] = []

  for (const repoName of new Set(input.repos)) {
    const repo = reposByName.get(repoName)
    if (!repo) {
      throw new Error(`Repository "${repoName}" is not linked to project "${project.name}".`)
    }
    if (!repo.isGit) {
      throw new Error(
        `Folder "${repoName}" is not a Git repository and cannot be mounted in Worktree mode.`
      )
    }

    const existing = existingByRepo.get(repo.name)
    const targetDir = checkedWorktreePath(paths.rootDir, workspaceRoot, repo.name, existing?.path)
    if (existing && (await exists(targetDir))) {
      continue
    }

    planned.push({ repoPath: repo.path, repoName: repo.name, targetDir })
  }

  checkWorkspaceDirectory(paths.rootDir, workspaceRoot, true)
  const created: typeof planned = []
  try {
    for (const mount of planned) {
      const { repoPath, repoName, targetDir } = mount
      const gitLink = join(targetDir, '.git')
      const alreadyRegistered = await exists(gitLink)
      const args = (await branchExists(repoPath, branch))
        ? [targetDir, branch]
        : ['-b', branch, targetDir, 'HEAD']
      try {
        await runGitChecked(repoPath, ['worktree', 'add', ...args])
      } finally {
        // A failed post-checkout hook can leave the new checkout registered.
        if (!alreadyRegistered && (await exists(gitLink))) created.push(mount)
      }
      existingByRepo.set(repoName, { repoName, path: targetDir, branch })
    }
  } catch (error) {
    const rollbackErrors: unknown[] = []
    for (const { repoPath, targetDir } of created.toReversed()) {
      try {
        await runGitChecked(repoPath, ['worktree', 'remove', targetDir])
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError)
        log?.({
          event: 'worktree_cleanup_issue',
          threadId: thread.id,
          stage: 'git_rollback',
          code: diagnosticErrorCode(rollbackError)
        })
      }
    }
    if (rollbackErrors.length > 0) {
      const message = error instanceof Error ? error.message : String(error)
      throw new AggregateError(
        rollbackErrors,
        `${message}\nCould not roll back ${rollbackErrors.length} newly created Git worktree(s).`,
        { cause: error }
      )
    }
    throw error
  }

  return Array.from(existingByRepo.values())
}

export async function removeThreadWorktrees(
  paths: CowooPaths,
  project: Project,
  thread: Thread,
  log?: DaemonLogWriter
): Promise<void> {
  const reposByName = new Map(project.repos.map((r) => [r.name, r]))
  const workspaceRoot = threadWorkspaceDir(paths, thread.id)
  for (const wt of thread.worktrees) {
    const worktreePath = checkedWorktreePath(paths.rootDir, workspaceRoot, wt.repoName, wt.path)
    const repo = reposByName.get(wt.repoName)
    if (repo?.isGit && (await exists(repo.path))) {
      try {
        await runGitChecked(repo.path, ['worktree', 'remove', '--force', worktreePath])
      } catch (error) {
        log?.({
          event: 'worktree_cleanup_issue',
          threadId: thread.id,
          stage: 'git_remove',
          code: diagnosticErrorCode(error)
        })
        await rm(worktreePath, { recursive: true, force: true })
      }
    } else {
      await rm(worktreePath, { recursive: true, force: true })
    }
  }
  if (checkWorkspaceDirectory(paths.rootDir, workspaceRoot)) {
    await rm(workspaceRoot, { recursive: true, force: true })
  }
}
