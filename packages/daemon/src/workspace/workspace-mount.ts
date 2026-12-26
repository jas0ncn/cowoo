import {
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
  symlinkSync,
  unlinkSync
} from 'node:fs'
import { mkdir, readdir, realpath, stat, symlink, unlink, lstat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'

const windows = process.platform === 'win32'

export function workspaceMountNameKey(name: string): string {
  return windows ? name.toLowerCase() : name
}

function isWithin(parent: string, child: string): boolean {
  const difference = relative(parent, child)
  return !isAbsolute(difference) && difference.split(sep)[0] !== '..'
}

export function checkWorkspaceDirectory(root: string, directory: string, create = false): boolean {
  const difference = relative(root, directory)
  if (!difference || !isWithin(root, directory))
    throw new Error('Workspace path is outside Cowoo data.')
  if (create) mkdirSync(root, { recursive: true })
  let current = root
  for (const name of difference.split(sep)) {
    current = join(current, name)
    const entry = lstatSync(current, { throwIfNoEntry: false })
    if (entry && !entry.isDirectory()) throw new Error('Workspace path must be a real directory.')
    if (!entry) {
      if (!create) return false
      mkdirSync(current)
    }
  }
  return true
}

export function workspaceMountPath(workspace: string, name: string): string {
  if (!name || name === '.' || name === '..' || isAbsolute(name) || /[/\\]/.test(name)) {
    throw new Error('Invalid workspace mount name.')
  }
  if (
    windows &&
    (/[:*?"<>|]|[ .]$/.test(name) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))
  ) {
    throw new Error('Invalid Windows workspace mount name.')
  }
  return join(workspace, name)
}

export function checkedWorktreePath(
  dataRoot: string,
  workspace: string,
  name: string,
  storedPath?: string
): string {
  const target = workspaceMountPath(workspace, name)
  if (storedPath !== undefined && relative(target, storedPath) !== '') {
    throw new Error('Git worktree path must be inside its thread workspace.')
  }
  checkWorkspaceDirectory(dataRoot, target)
  return target
}

export function ensureWorkspaceMount(
  dataRoot: string,
  workspace: string,
  mountName: string,
  targetPath: string
): void {
  const link = workspaceMountPath(workspace, mountName)
  const target = realpathSync.native(targetPath)
  const data = realpathSync.native(dataRoot)
  if (!statSync(target).isDirectory() || isWithin(data, target) || isWithin(target, data)) {
    throw new Error('Workspace mount must be a directory separate from Cowoo data.')
  }
  const entry = lstatSync(link, { throwIfNoEntry: false })
  if (entry) {
    if (!entry.isSymbolicLink())
      throw new Error('Workspace mount already exists as a real file or directory.')
    try {
      if (relative(realpathSync.native(link), target) === '') return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    unlinkSync(link)
  }
  symlinkSync(target, link, windows ? 'junction' : 'dir')
}

export function removeStaleWorkspaceMounts(workspace: string, names: readonly string[]): void {
  const current = new Set(names.map(workspaceMountNameKey))
  for (const entry of readdirSync(workspace, { withFileTypes: true })) {
    if (entry.isSymbolicLink() && !current.has(workspaceMountNameKey(entry.name))) {
      unlinkSync(join(workspace, entry.name))
    }
  }
}

async function statIfExists(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function checkWorkspaceDirectoryAsync(
  root: string,
  directory: string,
  create = false
): Promise<boolean> {
  const difference = relative(root, directory)
  if (!difference || !isWithin(root, directory))
    throw new Error('Workspace path is outside Cowoo data.')
  if (create) await mkdir(root, { recursive: true })
  let current = root
  for (const name of difference.split(sep)) {
    current = join(current, name)
    const entry = await statIfExists(current)
    if (entry && !entry.isDirectory()) throw new Error('Workspace path must be a real directory.')
    if (!entry) {
      if (!create) return false
      try {
        await mkdir(current)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        const existing = await statIfExists(current)
        if (!existing?.isDirectory()) {
          throw new Error('Workspace path must be a real directory.', { cause: error })
        }
      }
    }
  }
  return true
}

export async function ensureWorkspaceMountAsync(
  dataRoot: string,
  workspace: string,
  mountName: string,
  targetPath: string
): Promise<void> {
  const link = workspaceMountPath(workspace, mountName)
  const target = await realpath(targetPath)
  const data = await realpath(dataRoot)
  if (!(await stat(target)).isDirectory() || isWithin(data, target) || isWithin(target, data)) {
    throw new Error('Workspace mount must be a directory separate from Cowoo data.')
  }
  const entry = await statIfExists(link)
  if (entry) {
    if (!entry.isSymbolicLink())
      throw new Error('Workspace mount already exists as a real file or directory.')
    try {
      if (relative(await realpath(link), target) === '') return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await unlink(link)
  }
  await symlink(target, link, windows ? 'junction' : 'dir')
}

export async function removeStaleWorkspaceMountsAsync(
  workspace: string,
  names: readonly string[]
): Promise<void> {
  const current = new Set(names.map(workspaceMountNameKey))
  for (const entry of await readdir(workspace, { withFileTypes: true })) {
    if (entry.isSymbolicLink() && !current.has(workspaceMountNameKey(entry.name))) {
      await unlink(join(workspace, entry.name))
    }
  }
}
