import { open, readdir, realpath, stat } from 'node:fs/promises'
import { StringDecoder } from 'node:string_decoder'
import { isWithinRoot } from './project-directory.js'
import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { ProjectSubdirectory } from '@cowoo/shared'
import { threadWorkspaceDir, type CowooPaths } from '../paths/cowoo-paths.js'
import {
  checkWorkspaceDirectory,
  ensureWorkspaceMount,
  removeStaleWorkspaceMounts
} from './workspace-mount.js'

export const IGNORED_SUBDIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.turbo',
  'target',
  'vendor',
  'coverage',
  '__pycache__',
  'venv',
  '.venv'
])

const MAX_SCAN_DEPTH = 3
const MAX_SCAN_RESULTS = 150
const ANCESTOR_INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md'] as const
const MAX_INSTRUCTION_FILE_BYTES = 16 * 1024
const TRUNCATION_MARKER = '\n...(truncated)'
const MAX_TOTAL_INSTRUCTION_BYTES = 32 * 1024

export function toPosix(p: string): string {
  return sep === '\\' ? p.split(sep).join('/') : p
}

function hasInvalidPathChar(segment: string): boolean {
  for (let i = 0; i < segment.length; i++) {
    if (segment.charCodeAt(i) < 32 || '<>:"|?*'.includes(segment[i]!)) return true
  }
  return false
}

export function validateRelativeSegments(input: string): string[] {
  const normalized = input
    .replace(/\\/g, '/')
    .trim()
    .replace(/^(?:\.\/)+/, '')
    .replace(/\/+$/, '')
  if (!normalized) {
    throw new Error('Folder path contains invalid characters or traversal segments.')
  }
  const segments = normalized.split('/')
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || hasInvalidPathChar(segment)) {
      throw new Error('Folder path contains invalid characters or traversal segments.')
    }
  }
  return segments
}

/**
 * Validates and resolves a Local thread subdirectory inside projectRoot.
 * Returns a normalized POSIX relative subpath, or undefined when targeting projectRoot itself.
 */
export function resolveLocalThreadSubpath(
  projectRoot: string,
  rawPath: string,
  mode: 'existing' | 'create'
): string | undefined {
  const canonicalRoot = realpathSync(resolve(projectRoot))
  const trimmed = rawPath.trim()
  if (!trimmed) throw new Error('Folder path is required.')

  let targetAbs: string
  if (isAbsolute(trimmed)) {
    targetAbs = resolve(trimmed)
  } else {
    const segments = validateRelativeSegments(trimmed)
    if (segments.length === 0) return undefined
    targetAbs = resolve(canonicalRoot, ...segments)
  }

  if (mode === 'existing') {
    if (!existsSync(targetAbs)) {
      throw new Error('Selected folder does not exist.')
    }
    const info = statSync(targetAbs)
    if (!info.isDirectory()) {
      throw new Error('Selected path is not a folder.')
    }
    const canonicalTarget = realpathSync(targetAbs)
    if (!isWithinRoot(canonicalRoot, canonicalTarget)) {
      throw new Error('Selected folder must be inside the current project directory.')
    }
    const rel = relative(canonicalRoot, canonicalTarget)
    return rel ? toPosix(rel) : undefined
  }

  // For 'create' mode, walk up to the nearest existing ancestor and verify it stays inside canonicalRoot.
  let probe = targetAbs
  while (!existsSync(probe)) {
    try {
      const probeStat = lstatSync(probe)
      if (probeStat.isSymbolicLink()) {
        throw new Error('Target path is a broken symbolic link.')
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw error
      }
    }
    const parent = dirname(probe)
    if (parent === probe) break
    probe = parent
  }
  if (!existsSync(probe) || !isWithinRoot(canonicalRoot, realpathSync(probe))) {
    throw new Error('New folder must be created inside the current project directory.')
  }
  if (existsSync(targetAbs)) {
    const existingStat = statSync(targetAbs)
    if (!existingStat.isDirectory()) {
      throw new Error('A file with that name already exists at the target path.')
    }
    const canonicalExisting = realpathSync(targetAbs)
    if (!isWithinRoot(canonicalRoot, canonicalExisting)) {
      throw new Error('Target folder escapes the current project directory.')
    }
    const rel = relative(canonicalRoot, canonicalExisting)
    return rel ? toPosix(rel) : undefined
  }
  if (probe !== targetAbs && !statSync(probe).isDirectory()) {
    throw new Error('A file with that name already exists at the target path.')
  }

  mkdirSync(targetAbs, { recursive: true })
  const canonicalCreated = realpathSync(targetAbs)
  if (!isWithinRoot(canonicalRoot, canonicalCreated)) {
    throw new Error('Created folder escapes the current project directory.')
  }
  const rel = relative(canonicalRoot, canonicalCreated)
  return rel ? toPosix(rel) : undefined
}

export function resolveThreadCreateLocalSubpath(
  project: {
    readonly defaultWorkspaceMode: string
    readonly repos: readonly { readonly path: string }[]
  },
  input: {
    readonly workspaceMode?: string
    readonly localWorkspace?: { readonly mode: 'existing' | 'create'; readonly path: string }
  }
): string | undefined {
  if (!input.localWorkspace) return undefined
  const effectiveMode = input.workspaceMode ?? project.defaultWorkspaceMode
  if (effectiveMode !== 'local') {
    throw new Error('Custom thread directories are only supported in local workspace mode.')
  }
  const rootRepo = project.repos[0]
  if (!rootRepo) {
    throw new Error('Link a project folder before selecting a thread directory.')
  }
  return resolveLocalThreadSubpath(
    rootRepo.path,
    input.localWorkspace.path,
    input.localWorkspace.mode
  )
}

export function ensureLocalThreadWorkspace(
  paths: CowooPaths,
  threadId: string,
  targetAbsPath: string,
  mountName?: string
): string {
  const workspaceRoot = threadWorkspaceDir(paths, threadId)
  checkWorkspaceDirectory(paths.rootDir, workspaceRoot, true)
  const linkName = mountName || basename(targetAbsPath)
  ensureWorkspaceMount(paths.rootDir, workspaceRoot, linkName, targetAbsPath)
  removeStaleWorkspaceMounts(workspaceRoot, [linkName])
  return workspaceRoot
}

/**
 * Removes only the managed symlink container under ~/.cowoo/threads/{threadId}/workspace/.
 * Never deletes the user's real directory inside the project.
 */
export function removeLocalThreadWorkspace(paths: CowooPaths, threadId: string): void {
  const workspaceRoot = threadWorkspaceDir(paths, threadId)
  if (checkWorkspaceDirectory(paths.rootDir, workspaceRoot)) {
    removeStaleWorkspaceMounts(workspaceRoot, [])
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
}

export async function listProjectSubdirectories(
  projectRoot: string,
  query?: string
): Promise<ProjectSubdirectory[]> {
  const canonicalRoot = await realpath(projectRoot).catch(() => null)
  if (!canonicalRoot) return []
  const q = query?.trim().toLowerCase() ?? ''
  const visited = new Set([canonicalRoot])
  const results: ProjectSubdirectory[] = []

  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    if (prefix && (!q || prefix.toLowerCase().includes(q))) {
      const itemCount = entries.reduce(
        (count, entry) => count + Number(!entry.name.startsWith('.')),
        0
      )
      results.push({ subpath: prefix, itemCount })
    }
    if (depth >= MAX_SCAN_DEPTH || results.length >= MAX_SCAN_RESULTS) return
    const children = entries
      .filter(
        (entry) =>
          (entry.isDirectory() || entry.isSymbolicLink()) &&
          !entry.name.startsWith('.') &&
          !IGNORED_SUBDIRS.has(entry.name)
      )
      .toSorted((a, b) => a.name.localeCompare(b.name))
    for (const entry of children) {
      if (results.length >= MAX_SCAN_RESULTS) break
      const child = await realpath(join(dir, entry.name)).catch(() => null)
      if (!child || !isWithinRoot(canonicalRoot, child) || visited.has(child)) continue
      if (entry.isSymbolicLink() && !(await stat(child).catch(() => null))?.isDirectory()) continue
      visited.add(child)
      const path = prefix ? prefix + '/' + entry.name : entry.name
      if (depth + 1 === MAX_SCAN_DEPTH && !path.toLowerCase().includes(q)) continue
      await walk(child, path, depth + 1)
    }
  }
  await walk(canonicalRoot, '', 0)
  return results
}

async function readInstruction(file: string, limit: number): Promise<string> {
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.alloc(limit + 1)
    let size = 0
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, null)
      if (!bytesRead) break
      size += bytesRead
    }
    if (size <= limit) return buffer.toString('utf8', 0, size).trim()
    const prefix = new StringDecoder('utf8')
      .write(buffer.subarray(0, limit - TRUNCATION_MARKER.length))
      .trim()
    return prefix ? prefix + TRUNCATION_MARKER : ''
  } finally {
    await handle.close()
  }
}

export interface InheritedProjectInstruction {
  readonly relativePath: string
  readonly content: string
}

/**
 * Reads AGENTS.md / CLAUDE.md from ancestor directories (projectRoot down to parent of subpath),
 * excluding the target subdirectory itself so engines don't see duplicate instructions.
 */
export async function readInheritedProjectInstructions(
  projectRoot: string,
  subpath: string
): Promise<InheritedProjectInstruction[]> {
  if (!subpath.trim()) return []
  const canonicalRoot = await realpath(projectRoot).catch(() => null)
  if (!canonicalRoot) return []
  const segments = validateRelativeSegments(subpath)
  if (segments.length === 0) return []

  // Ancestor dirs from projectRoot down to parent of target subdirectory (excluding target itself).
  const ancestorPrefixes: string[] = ['']
  for (let i = 0; i < segments.length - 1; i++) {
    ancestorPrefixes.push(segments.slice(0, i + 1).join('/'))
  }

  const out: InheritedProjectInstruction[] = []
  let totalBytes = 0

  for (const prefix of ancestorPrefixes) {
    const dirAbs = prefix ? join(canonicalRoot, prefix) : canonicalRoot
    for (const fileName of ANCESTOR_INSTRUCTION_FILES) {
      if (MAX_TOTAL_INSTRUCTION_BYTES - totalBytes <= TRUNCATION_MARKER.length) return out
      const candidate = join(dirAbs, fileName)
      try {
        const canonicalFile = await realpath(candidate)
        if (!isWithinRoot(canonicalRoot, canonicalFile)) continue
        const info = await stat(canonicalFile)
        if (!info.isFile() || info.size === 0) continue
        const remaining = Math.min(
          MAX_INSTRUCTION_FILE_BYTES,
          MAX_TOTAL_INSTRUCTION_BYTES - totalBytes
        )
        const clipped = await readInstruction(canonicalFile, remaining)
        if (!clipped || Buffer.byteLength(clipped) > remaining) continue
        totalBytes += Buffer.byteLength(clipped, 'utf8')
        out.push({
          relativePath: prefix ? `${prefix}/${fileName}` : fileName,
          content: clipped
        })
      } catch {
        continue
      }
    }
  }

  return out
}
