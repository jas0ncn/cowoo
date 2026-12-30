import { opendir, stat, access, constants } from 'node:fs/promises'
import { existsSync, mkdirSync, opendirSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { ProjectRepo, WorkspaceMode } from '@cowoo/shared'
import {
  projectAgentsDir,
  projectWorkspaceDir,
  threadNotesDir,
  type CowooPaths
} from '../paths/cowoo-paths.js'
import {
  checkWorkspaceDirectory,
  ensureWorkspaceMount,
  removeStaleWorkspaceMounts,
  workspaceMountNameKey
} from './workspace-mount.js'

function repoName(absPath: string, usedNames: Set<string>) {
  const baseName = basename(absPath) || 'root'
  let uniqueName = baseName
  let suffix = 2
  while (usedNames.has(workspaceMountNameKey(uniqueName))) {
    uniqueName = `${baseName}-${suffix}`
    suffix += 1
  }
  usedNames.add(workspaceMountNameKey(uniqueName))
  return uniqueName
}
export async function inspectRepoPathsAsync(paths: readonly string[]): Promise<ProjectRepo[]> {
  const used = new Set<string>()
  const repos: ProjectRepo[] = []
  for (const raw of paths) {
    const path = resolve(raw)
    if (!(await stat(path)).isDirectory()) throw new Error('Expected a directory')
    await access(
      path,
      process.platform === 'win32' ? constants.R_OK : constants.R_OK | constants.X_OK
    )
    repos.push({
      path,
      name: repoName(path, used),
      isGit: await stat(join(path, '.git')).then(
        () => true,
        () => false
      )
    })
  }
  return repos
}
export function inspectRepoPaths(repoPaths: readonly string[]): ProjectRepo[] {
  const usedNames = new Set<string>()
  return repoPaths.map((rawPath) => {
    const absPath = resolve(rawPath)
    if (!existsSync(absPath) || !statSync(absPath).isDirectory()) {
      throw new Error(`Repository folder does not exist: ${absPath}`)
    }
    return {
      name: repoName(absPath, usedNames),
      path: absPath,
      isGit: existsSync(join(absPath, '.git'))
    }
  })
}

export function assertWorkspaceModeRepos(mode: WorkspaceMode, repos: readonly ProjectRepo[]): void {
  if (mode === 'local' && repos.length > 1) {
    throw new Error('Local mode supports at most one linked folder.')
  }
  if (mode === 'worktree' && repos.some((repo) => !repo.isGit)) {
    throw new Error('Worktree mode requires every linked folder to be a Git repository.')
  }
}

function isProjectContent(name: string): boolean {
  return name !== '.git' && name !== '.DS_Store'
}

export async function scanProjectContent(paths: readonly string[]): Promise<boolean> {
  for (const path of paths) {
    try {
      const directory = await opendir(path)
      for await (const entry of directory) {
        if (isProjectContent(entry.name)) return true
      }
    } catch {
      return true
    }
  }
  return false
}

export function hasProjectContent(repos: readonly ProjectRepo[]): boolean {
  return repos.some((repo) => {
    try {
      const directory = opendirSync(repo.path)
      try {
        for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
          if (isProjectContent(entry.name)) return true
        }
        return false
      } finally {
        directory.closeSync()
      }
    } catch {
      // Let the Manager report an unreadable linked directory during its review.
      return true
    }
  })
}

export function ensureProjectWorkspace(
  paths: CowooPaths,
  projectId: string,
  repos: readonly ProjectRepo[]
): string {
  const workspaceRoot = projectWorkspaceDir(paths, projectId)
  checkWorkspaceDirectory(paths.rootDir, workspaceRoot, true)

  for (const repo of repos) {
    ensureWorkspaceMount(paths.rootDir, workspaceRoot, repo.name, repo.path)
  }
  return workspaceRoot
}

export function provisionProjectWorkspace(
  paths: CowooPaths,
  projectId: string,
  repos: readonly ProjectRepo[]
): string {
  const workspaceRoot = ensureProjectWorkspace(paths, projectId, repos)
  // Keep agents/ as a sibling directory outside workspace/ so repo search tools never scan memories.
  mkdirSync(projectAgentsDir(paths, projectId), { recursive: true })

  removeStaleWorkspaceMounts(
    workspaceRoot,
    repos.map((repo) => repo.name)
  )
  return workspaceRoot
}

export function ensureThreadNotesDir(paths: CowooPaths, threadId: string): string {
  const dir = threadNotesDir(paths, threadId)
  mkdirSync(dir, { recursive: true })
  return dir
}
