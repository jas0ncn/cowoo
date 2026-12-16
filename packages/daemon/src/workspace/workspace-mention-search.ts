import { execFile } from 'node:child_process'
import { readdir, realpath, stat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { promisify } from 'node:util'
import {
  displayWorkspacePath,
  stripThreadWorkspacePrefix,
  THREAD_WORKSPACE_TREE_PREFIX,
  type WorkspaceMention
} from '@cowoo/shared'
import { listSkillCatalog } from './skill-catalog.js'
import type { FileWorkspace as Workspace } from './workspace-file-browser.js'

const execFileAsync = promisify(execFile)

type WorkspaceMount = Workspace['mounts'][number]

const skipTraversal = new Set([
  'node_modules',
  '.pnpm',
  '.pnpm-store',
  '.next',
  '.venv',
  '__pycache__',
  '.worktrees'
])
const MAX_SEARCH_DEPTH = 12
const MAX_VISITED_DIRS = 500
const GIT_LS_MAX_BUFFER = 16 * 1024 * 1024

function matchesQuery(
  path: string,
  name: string,
  query: string,
  singleMountName: string | undefined
): boolean {
  if (!query) return true
  const candidate = query.startsWith('./')
    ? displayWorkspacePath(path, singleMountName)
    : query.includes('/')
      ? stripThreadWorkspacePrefix(path)
      : name
  return candidate.toLowerCase().includes(query)
}

async function listGitFiles(mountPath: string, signal?: AbortSignal): Promise<string[] | null> {
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-C', mountPath, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      { encoding: 'utf8', maxBuffer: GIT_LS_MAX_BUFFER, signal }
    )
    return stdout ? stdout.split('\0').filter(Boolean) : []
  } catch (error) {
    if (signal?.aborted) throw error
    return null
  }
}

function collectGitMountMentions(
  mount: WorkspaceMount,
  relPaths: readonly string[],
  query: string,
  singleMountName: string | undefined,
  folders: WorkspaceMention[],
  files: WorkspaceMention[],
  limit: number
): void {
  if (!query) {
    const topFolders = new Set<string>()
    const topFiles = new Set<string>()
    for (const relPath of relPaths) {
      const slash = relPath.indexOf('/')
      if (slash === -1) topFiles.add(relPath)
      else topFolders.add(relPath.slice(0, slash))
    }
    for (const name of [...topFolders].toSorted((a, b) => a.localeCompare(b))) {
      folders.push({ kind: 'folder', path: posix.join(mount.name, name) })
    }
    for (const name of [...topFiles].toSorted((a, b) => a.localeCompare(b))) {
      files.push({ kind: 'file', path: posix.join(mount.name, name) })
    }
    return
  }

  const folderPaths = new Set<string>()
  const sortedFiles = [...relPaths].toSorted((a, b) => a.localeCompare(b))
  for (const relPath of sortedFiles) {
    let slash = relPath.indexOf('/')
    while (slash !== -1) {
      folderPaths.add(relPath.slice(0, slash))
      slash = relPath.indexOf('/', slash + 1)
    }
  }

  for (const relFolder of [...folderPaths].toSorted((a, b) => a.localeCompare(b))) {
    if (folders.length >= limit) break
    const path = posix.join(mount.name, relFolder)
    const name = posix.basename(relFolder)
    if (matchesQuery(path, name, query, singleMountName)) {
      folders.push({ kind: 'folder', path })
    }
  }

  for (const relFile of sortedFiles) {
    if (files.length >= limit) break
    const path = posix.join(mount.name, relFile)
    const name = posix.basename(relFile)
    if (matchesQuery(path, name, query, singleMountName)) {
      files.push({ kind: 'file', path })
    }
  }
}

async function searchFallbackMount(
  mount: WorkspaceMount,
  query: string,
  singleMountName: string | undefined,
  folders: WorkspaceMention[],
  files: WorkspaceMention[],
  limit: number,
  signal?: AbortSignal,
  excludedNames?: ReadonlySet<string>
): Promise<void> {
  if (folders.length >= limit && files.length >= limit) return
  const dirs = [{ path: mount.name, directory: mount.path, depth: 0 }]
  const visited = new Set<string>()
  const nestedRepos: Array<{ name: string; path: string }> = []
  for (let i = 0; i < dirs.length; i++) {
    signal?.throwIfAborted()
    const dir = dirs[i]!
    const real = await realpath(dir.directory).catch(() => null)
    if (!real || visited.has(real)) continue
    visited.add(real)
    const entries = await readdir(dir.directory, { withFileTypes: true }).catch(() => [])
    if (query && entries.some((entry) => entry.name === '.git')) {
      nestedRepos.push({ name: dir.path, path: dir.directory })
      continue
    }
    for (const entry of entries.toSorted((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === '.git' || (dir.depth === 0 && excludedNames?.has(entry.name))) continue
      if (excludedNames && entry.isSymbolicLink()) continue
      const path = posix.join(dir.path, entry.name)
      const absolute = join(dir.directory, entry.name)
      const info = entry.isSymbolicLink() ? await stat(absolute).catch(() => null) : entry
      if (
        query &&
        info?.isDirectory() &&
        !skipTraversal.has(entry.name) &&
        dir.depth < MAX_SEARCH_DEPTH &&
        visited.size + dirs.length - i <= MAX_VISITED_DIRS
      )
        dirs.push({ path, directory: absolute, depth: dir.depth + 1 })
      if (!matchesQuery(path, entry.name, query, singleMountName)) continue
      if (info?.isDirectory() && folders.length < limit) folders.push({ kind: 'folder', path })
      if (info?.isFile() && files.length < limit) files.push({ kind: 'file', path })
      if (folders.length === limit && files.length === limit) break
    }
  }
  if (nestedRepos.length > 0) {
    const results = await Promise.all(
      nestedRepos.map(async (repo) => {
        const gitFiles = await listGitFiles(repo.path, signal)
        if (gitFiles === null) return null
        const repoFolders: WorkspaceMention[] = []
        const repoFiles: WorkspaceMention[] = []
        collectGitMountMentions(
          repo,
          gitFiles,
          query,
          singleMountName,
          repoFolders,
          repoFiles,
          limit
        )
        return { folders: repoFolders, files: repoFiles }
      })
    )
    for (const result of results) {
      if (!result) continue
      const folderRoom = Math.max(0, limit - folders.length)
      const fileRoom = Math.max(0, limit - files.length)
      if (folderRoom > 0) folders.push(...result.folders.slice(0, folderRoom))
      if (fileRoom > 0) files.push(...result.files.slice(0, fileRoom))
    }
  }
}

export async function searchMentionPaths(
  workspace: Workspace,
  query: string,
  signal?: AbortSignal
): Promise<WorkspaceMention[]> {
  const folders: WorkspaceMention[] = []
  const files: WorkspaceMention[] = []
  const singleMountName = workspace.mounts.length === 1 ? workspace.mounts[0]?.name : undefined
  const limit = query ? 20 : Infinity

  for (const mount of workspace.mounts) {
    signal?.throwIfAborted()
    if (folders.length === limit && files.length === limit) break
    const gitFiles = await listGitFiles(mount.path, signal)
    if (gitFiles !== null) {
      collectGitMountMentions(mount, gitFiles, query, singleMountName, folders, files, limit)
    } else {
      await searchFallbackMount(mount, query, singleMountName, folders, files, limit, signal)
    }
  }
  const root = await realpath(workspace.root).catch(() => null)
  const mountPaths = await Promise.all(
    workspace.mounts.map(({ path }) => realpath(path).catch(() => null))
  )
  if (root && !mountPaths.includes(root)) {
    await searchFallbackMount(
      { name: THREAD_WORKSPACE_TREE_PREFIX, path: root },
      query,
      singleMountName,
      folders,
      files,
      limit,
      signal,
      new Set(workspace.mounts.map(({ name }) => name))
    )
  }
  return [...folders, ...files]
}

export async function searchWorkspaceMentions(
  workspace: Workspace,
  input: string,
  signal?: AbortSignal,
  isSkillEnabled?: (canonicalPath: string) => boolean
): Promise<WorkspaceMention[]> {
  const query = input.trim().toLowerCase()
  const [catalog, paths] = await Promise.all([
    listSkillCatalog(
      workspace.mounts.map((m) => m.path),
      { isEnabled: isSkillEnabled }
    ),
    searchMentionPaths(workspace, query, signal)
  ])
  const skills = catalog
    .filter(
      (skill) =>
        skill.enabled &&
        (skill.name.toLowerCase().includes(query) ||
          skill.description.toLowerCase().includes(query))
    )
    .map(({ name, description, path }) => ({ kind: 'skill' as const, name, description, path }))
  return [...skills, ...paths]
}
