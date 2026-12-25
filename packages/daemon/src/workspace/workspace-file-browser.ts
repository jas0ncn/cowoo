import {
  canonicalFilePath,
  resolveFilePath,
  resolveWorkspaceFileCanonicalPath,
  workspacePath,
  type FileWorkspace
} from './workspace-file-paths.js'
export {
  resolveWorkspaceWatchPath,
  resolveWorkspaceFileCanonicalPath,
  resolveWorkspaceFileTargetPath,
  workspacePath,
  type FileWorkspace
} from './workspace-file-paths.js'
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
import { dirname, extname, isAbsolute, join, relative, sep } from 'node:path'
import {
  MAX_PDF_PREVIEW_BYTES,
  THREAD_WORKSPACE_TREE_PREFIX,
  type FileBrowserPreview,
  type SaveFileInput,
  type WorkspaceFileEntry
} from '@cowoo/shared'
import { isWithinRoot } from './project-directory.js'
import { fileWorkspace } from './thread-workspace.js'
export { fileWorkspace }

const maxPreviewBytes = 2 * 1024 * 1024
const maxImagePreviewBytes = 16 * 1024 * 1024

export async function listWorkspaceDirectory(
  workspace: FileWorkspace,
  path: string
): Promise<WorkspaceFileEntry[]> {
  const mountNames = new Set(workspace.mounts.map(({ name }) => name))
  if (!path) {
    const mounts: WorkspaceFileEntry[] = workspace.mounts.map(({ name }) => ({
      name,
      path: name,
      directory: true,
      rootKind: 'mount'
    }))
    const entries = await readdir(workspace.root).catch(() => [])
    if (!mounts.length || entries.some((name) => name !== '.DS_Store' && !mountNames.has(name))) {
      mounts.unshift({
        name: 'Thread Workspace',
        path: THREAD_WORKSPACE_TREE_PREFIX,
        directory: true,
        rootKind: 'thread_workspace'
      })
    }
    return mounts
  }
  const [name, ...parts] = path.split('/')
  const threadRoot = name === THREAD_WORKSPACE_TREE_PREFIX
  const rootPath = threadRoot
    ? workspace.root
    : workspace.mounts.find((item) => item.name === name)?.path
  if (
    !rootPath ||
    (threadRoot && mountNames.has(parts[0] ?? '')) ||
    parts.some((part) => !part || part === '..' || part === '.')
  )
    throw new Error('Invalid workspace directory')
  const existingRoot = await realpath(rootPath).catch((error: NodeJS.ErrnoException) => {
    if (threadRoot && parts.length === 0 && error.code === 'ENOENT') return null
    throw error
  })
  if (!existingRoot) return []
  let dir = existingRoot
  const root = dir
  const ancestors = new Set([dir])
  for (const part of parts) {
    if (part.includes(sep) || isAbsolute(part)) throw new Error('Invalid workspace directory')
    dir = await realpath(join(dir, part))
    if (
      !isWithinRoot(root, dir) ||
      (threadRoot && mountNames.has(relative(root, dir).split(sep)[0]!))
    )
      throw new Error('Directory outside workspace')
    if (ancestors.has(dir)) throw new Error('Directory cycle')
    ancestors.add(dir)
  }
  const entries = await readdir(dir, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (threadRoot && parts.length === 0 && error.code === 'ENOENT') return []
      throw error
    }
  )
  const result: WorkspaceFileEntry[] = []
  for (const entry of entries) {
    if (
      threadRoot &&
      parts.length === 0 &&
      (entry.name === '.DS_Store' || mountNames.has(entry.name))
    )
      continue
    let directory = entry.isDirectory()
    if (entry.isSymbolicLink()) {
      const target = await realpath(join(dir, entry.name)).catch(() => null)
      if (
        !target ||
        !isWithinRoot(root, target) ||
        (threadRoot && mountNames.has(relative(root, target).split(sep)[0]!))
      )
        continue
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

async function readFileBytes(canonical: string, limit: number) {
  // Nonblocking open allows a link to a FIFO to fail the regular-file check without hanging.
  const file = await open(
    canonical,
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW
  )
  try {
    const info = await file.stat()
    if (!info.isFile() || (await realpath(canonical)) !== canonical)
      throw new Error('Not a regular file')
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

export const maxVideoPreviewBytes = 512 * 1024 * 1024
export const videoTypes: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.m4v': 'video/x-m4v'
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

export async function readPreviewImage(workspace: FileWorkspace, path: string) {
  const canonical = await resolveWorkspaceFileCanonicalPath(workspace, path)
  const mime = imageTypes[extname(canonical).toLowerCase()]
  if (!mime) throw new Error('Unsupported image')
  const { bytes } = await readFileBytes(canonical, maxImagePreviewBytes)
  return { bytes, mime }
}

export async function previewFile(
  workspace: FileWorkspace,
  path: string
): Promise<FileBrowserPreview> {
  const resolved = await resolveFilePath(workspace, path)
  const { requested, target } = resolved
  const canonical = await canonicalFilePath(workspace, resolved)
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
  if (info.isFile() && videoTypes[extension] && (await workspacePath(workspace, canonical))) {
    return {
      ...location,
      kind: 'video',
      mimeType: videoTypes[extension],
      sizeBytes: info.size,
      playable: info.size <= maxVideoPreviewBytes
    }
  }
  if (info.isFile() && extension === '.pdf') {
    return {
      ...location,
      kind: 'pdf',
      mimeType: 'application/pdf',
      sizeBytes: info.size,
      previewable: info.size <= MAX_PDF_PREVIEW_BYTES
    }
  }
  if (/^\.(?:docx?|pptx?|xlsx?|rtf)$/.test(extension)) return { ...location, kind: 'unsupported' }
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
  const target = await realpath((await resolveFilePath(workspace, path)).target)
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
