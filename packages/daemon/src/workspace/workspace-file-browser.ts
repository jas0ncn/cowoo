import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import {
  access,
  chmod,
  lstat,
  open,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { FileBrowserPreview, SaveFileInput, WorkspaceFileEntry } from '@cowoo/shared'
import { fileWorkspace } from './thread-workspace.js'
export { fileWorkspace }

const maxPreviewBytes = 2 * 1024 * 1024
const maxImagePreviewBytes = 16 * 1024 * 1024

export type FileWorkspace = Awaited<ReturnType<typeof fileWorkspace>>

async function workspacePath(workspace: FileWorkspace, canonical: string): Promise<string | null> {
  for (const mount of workspace.mounts) {
    const root = await realpath(mount.path).catch(() => null)
    if (!root) continue
    const rest = relative(root, canonical)
    if (rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest)) {
      return [mount.name, ...rest.split(sep).filter(Boolean)].join('/')
    }
  }
  return null
}

export async function listWorkspaceDirectory(
  workspace: FileWorkspace,
  path: string
): Promise<WorkspaceFileEntry[]> {
  if (!path) return workspace.mounts.map(({ name }) => ({ name, path: name, directory: true }))
  const [name, ...parts] = path.split('/')
  const mount = workspace.mounts.find((item) => item.name === name)
  if (!mount || parts.some((part) => !part || part === '..' || part === '.'))
    throw new Error('Invalid workspace directory')
  let dir = await realpath(mount.path)
  const ancestors = new Set([dir])
  for (const part of parts) {
    if (part.includes(sep) || isAbsolute(part)) throw new Error('Invalid workspace directory')
    dir = await realpath(join(dir, part))
    if (ancestors.has(dir)) throw new Error('Directory cycle')
    ancestors.add(dir)
  }
  const entries = await readdir(dir, { withFileTypes: true })
  const result: WorkspaceFileEntry[] = []
  for (const entry of entries) {
    let directory = entry.isDirectory()
    if (entry.isSymbolicLink()) {
      const target = await realpath(join(dir, entry.name)).catch(() => null)
      if (!target) continue
      const info = await stat(target).catch(() => null)
      directory = Boolean(info?.isDirectory())
      if (directory && (ancestors.has(target) || dir.startsWith(target + sep))) continue
      if (!directory && !info?.isFile()) continue
    } else if (!directory && !entry.isFile()) continue
    result.push({ name: entry.name, path: `${path}/${entry.name}`, directory })
  }
  return result.toSorted(
    (a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name)
  )
}

function expandTilde(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homedir(), path.slice(2))
  return path
}

function resolveFilePath(workspace: FileWorkspace, path: string) {
  if (path.includes('\0')) throw new Error('Invalid file path')
  const input = expandTilde(path)
  const requested = resolve(workspace.root, input)
  const localPath = relative(workspace.root, requested)
  const [alias, ...parts] = localPath.split(sep)
  const mount = !isAbsolute(localPath) && workspace.mounts.find((item) => item.name === alias)
  if (mount) return { requested, target: join(mount.path, ...parts) }

  const target =
    !isAbsolute(input) && workspace.mounts.length === 1
      ? resolve(workspace.mounts[0]!.path, input)
      : requested
  return { requested: target, target }
}

async function readFileBytes(canonical: string, limit: number) {
  // Nonblocking open allows a link to a FIFO to fail the regular-file check without hanging.
  const file = await open(canonical, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile()) throw new Error('Not a regular file')
    if (info.size > limit) throw new Error('File exceeds preview limit')
    const buffer = Buffer.alloc(info.size)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    return { bytes: buffer.subarray(0, offset), mode: info.mode }
  } finally {
    await file.close()
  }
}

async function readTextFile(canonical: string) {
  const { bytes, mode } = await readFileBytes(canonical, maxPreviewBytes)
  if (bytes.includes(0)) throw new Error('Binary file')
  const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  return {
    content,
    revision: createHash('sha256').update(bytes).digest('hex'),
    mode,
    bom: bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))
  }
}

const imageTypes: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon'
}

export async function resolveWorkspaceFileCanonicalPath(
  workspace: FileWorkspace,
  path: string
): Promise<string> {
  return realpath(resolveFilePath(workspace, path).target)
}

export function resolveWorkspaceFileTargetPath(workspace: FileWorkspace, path: string): string {
  return resolveFilePath(workspace, path).target
}

export async function readPreviewImage(workspace: FileWorkspace, path: string) {
  const canonical = await realpath(resolveFilePath(workspace, path).target)
  const mime = imageTypes[extname(canonical).toLowerCase()]
  if (!mime) throw new Error('Unsupported image')
  const { bytes } = await readFileBytes(canonical, maxImagePreviewBytes)
  return { bytes, mime }
}

export async function previewFile(
  workspace: FileWorkspace,
  path: string
): Promise<FileBrowserPreview> {
  const { requested, target } = resolveFilePath(workspace, path)
  const canonical = await realpath(target)
  const info = await stat(canonical)
  let logical: string | null = null
  for (const mount of workspace.mounts) {
    for (const base of [join(workspace.root, mount.name), mount.path]) {
      const rest = relative(base, requested)
      if (rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest)) {
        logical = [mount.name, ...rest.split(sep).filter(Boolean)].join('/')
        break
      }
    }
    if (logical !== null) break
  }
  const location = {
    path: logical === null ? canonical : requested,
    workspacePath: logical ?? (await workspacePath(workspace, canonical)),
    localPath: target,
    isDirectory: info.isDirectory()
  }
  const extension = extname(canonical).toLowerCase()
  if (info.isFile() && extension === '.svg') {
    if (info.size > maxImagePreviewBytes) return { ...location, kind: 'unsupported' }
    if (info.size > maxPreviewBytes) {
      return { ...location, kind: 'image', fallbackReason: 'exceeds_text_limit' }
    }
  } else if (!info.isDirectory() && imageTypes[extension]) {
    return { ...location, kind: 'image' }
  }
  try {
    const { content, revision } = await readTextFile(canonical)
    return { ...location, content, revision }
  } catch {
    return { ...location, kind: 'unsupported' }
  }
}

export class FileEditConflict extends Error {}
const savingFiles = new Set<string>()

export async function saveFile(
  workspace: FileWorkspace,
  path: string,
  input: SaveFileInput,
  onSaved?: (info: {
    readonly canonicalPath: string
    readonly previousContent: string
  }) => void | Promise<void>
) {
  const target = await realpath(resolveFilePath(workspace, path).target)
  if ((await workspacePath(workspace, target)) === null) throw new Error('File outside workspace')
  if (savingFiles.has(target)) throw new FileEditConflict('Another save is in progress')
  savingFiles.add(target)
  const temporary = join(dirname(target), `.cowoo-${randomUUID()}.tmp`)
  try {
    await access(target, constants.W_OK)
    const original = await readTextFile(target)
    if (original.revision !== input.revision) throw new FileEditConflict('File changed on disk')
    const bytes = Buffer.from((original.bom ? '\ufeff' : '') + input.content)
    if (bytes.length > maxPreviewBytes || bytes.includes(0))
      throw new Error('Unsupported file content')
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 })
    await chmod(temporary, original.mode & 0o777)
    if (
      !(await lstat(target)).isFile() ||
      (await readTextFile(target)).revision !== original.revision
    ) {
      throw new FileEditConflict('File changed on disk')
    }
    await rename(temporary, target)
    await onSaved?.({ canonicalPath: target, previousContent: original.content })
    return { revision: createHash('sha256').update(bytes).digest('hex') }
  } finally {
    savingFiles.delete(target)
    await rm(temporary, { force: true })
  }
}
