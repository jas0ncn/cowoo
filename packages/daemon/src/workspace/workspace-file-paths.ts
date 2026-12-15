import { lstat, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { THREAD_WORKSPACE_TREE_PREFIX, stripThreadWorkspacePrefix } from '@cowoo/shared'
import { isWithinRoot } from './project-directory.js'
import type { fileWorkspace } from './thread-workspace.js'

export type FileWorkspace = Awaited<ReturnType<typeof fileWorkspace>>

export async function workspacePath(
  workspace: FileWorkspace,
  canonical: string
): Promise<string | null> {
  for (const mount of workspace.mounts) {
    const root = await realpath(mount.path).catch(() => null)
    if (!root) continue
    const rest = relative(root, canonical)
    if (rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest)) {
      return [mount.name, ...rest.split(sep).filter(Boolean)].join('/')
    }
  }
  const root = await realpath(workspace.root).catch(() => null)
  if (!root || !isWithinRoot(root, canonical)) return null
  const parts = relative(root, canonical).split(sep).filter(Boolean)
  if (workspace.mounts.some(({ name }) => name === parts[0])) return null
  return [THREAD_WORKSPACE_TREE_PREFIX, ...parts].join('/')
}

function expandTilde(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homedir(), path.slice(2))
  return path
}

export async function resolveWorkspaceWatchPath(workspace: FileWorkspace, path: string) {
  const target = (await resolveFilePath(workspace, path)).target
  await confirmWorkspaceTarget(workspace, target)
  return target
}

async function confirmWorkspaceTarget(
  workspace: FileWorkspace,
  target: string,
  threadRoot = false
) {
  let ancestor = target
  let canonical: string | undefined
  while (!canonical) {
    canonical = await realpath(ancestor).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined
      throw error
    })
    if (canonical) break
    const parent = dirname(ancestor)
    if (parent === ancestor) throw new Error('File outside workspace')
    ancestor = parent
  }
  const logical = await workspacePath(workspace, canonical)
  if (!logical || (threadRoot && logical.split('/')[0] !== THREAD_WORKSPACE_TREE_PREFIX))
    throw new Error('File outside workspace')
}

export async function resolveFilePath(workspace: FileWorkspace, path: string) {
  if (path.includes('\0')) throw new Error('Invalid file path')
  const input = expandTilde(path)
  const workspaceRelative = stripThreadWorkspacePrefix(input)
  if (workspaceRelative !== input) {
    const target = resolve(workspace.root, workspaceRelative)
    const [first] = relative(workspace.root, target).split(sep)
    if (
      !isWithinRoot(workspace.root, target) ||
      workspace.mounts.some(({ name }) => name === first)
    )
      throw new Error('File outside workspace')
    await confirmWorkspaceTarget(workspace, target, true)
    return { requested: target, target, scoped: true, threadRoot: true }
  }
  const requested = resolve(workspace.root, input)
  const localPath = relative(workspace.root, requested)
  const [alias, ...parts] = localPath.split(sep)
  const mount = !isAbsolute(localPath) && workspace.mounts.find((item) => item.name === alias)
  if (mount) {
    const target = join(mount.path, ...parts)
    await confirmWorkspaceTarget(workspace, target)
    return { requested, target, scoped: true, threadRoot: false }
  }

  const target =
    !isAbsolute(input) &&
    workspace.mounts.length === 1 &&
    !(await lstat(requested).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false
        throw error
      }
    ))
      ? resolve(workspace.mounts[0]!.path, input)
      : requested
  const scoped =
    !isAbsolute(input) ||
    isWithinRoot(workspace.root, requested) ||
    workspace.mounts.some((item) => isWithinRoot(item.path, requested))
  if (scoped) await confirmWorkspaceTarget(workspace, target)
  return { requested: target, target, scoped, threadRoot: false }
}

export async function canonicalFilePath(
  workspace: FileWorkspace,
  resolved: Awaited<ReturnType<typeof resolveFilePath>>
) {
  const canonical = await realpath(resolved.target)
  if (resolved.scoped) {
    const logical = await workspacePath(workspace, canonical)
    if (!logical || (resolved.threadRoot && logical.split('/')[0] !== THREAD_WORKSPACE_TREE_PREFIX))
      throw new Error('File outside workspace')
  }
  return canonical
}

export async function resolveWorkspaceFileCanonicalPath(
  workspace: FileWorkspace,
  path: string
): Promise<string> {
  return canonicalFilePath(workspace, await resolveFilePath(workspace, path))
}

export async function resolveWorkspaceFileTargetPath(
  workspace: FileWorkspace,
  path: string
): Promise<string> {
  return (await resolveFilePath(workspace, path)).target
}
