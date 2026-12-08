import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { ProjectSubdirectory } from '@cowoo/shared'
import { threadWorkspaceDir, type CowooPaths } from '../paths/cowoo-paths.js'

const IGNORED_SUBDIRS = new Set([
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
const MAX_TOTAL_INSTRUCTION_BYTES = 32 * 1024

function toPosix(p: string): string {
  return sep === '\\' ? p.split(sep).join('/') : p
}

function isWithinRoot(canonicalRoot: string, canonicalTarget: string): boolean {
  const rel = relative(canonicalRoot, canonicalTarget)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

function hasInvalidPathChar(segment: string): boolean {
  for (let i = 0; i < segment.length; i++) {
    if (segment.charCodeAt(i) < 32 || '<>:"|?*'.includes(segment[i]!)) return true
  }
  return false
}

function validateRelativeSegments(input: string): string[] {
  const normalized = input
    .replace(/\\/g, '/')
    .trim()
    .replace(/^\/+|\/+$/g, '')
  if (!normalized) return []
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
    const stat = statSync(targetAbs)
    if (!stat.isDirectory()) {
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
  mkdirSync(workspaceRoot, { recursive: true })

  const linkName = mountName || basename(targetAbsPath)
  const linkPath = join(workspaceRoot, linkName)
  const resolvedTarget = resolve(targetAbsPath)

  for (const entry of readdirSync(workspaceRoot)) {
    if (entry === linkName) continue
    const entryPath = join(workspaceRoot, entry)
    if (lstatSync(entryPath).isSymbolicLink()) unlinkSync(entryPath)
  }

  const info = lstatSync(linkPath, { throwIfNoEntry: false })
  if (info) {
    if (!info.isSymbolicLink()) {
      throw new Error(`Workspace mount path already exists: ${linkPath}`)
    }
    if (resolve(workspaceRoot, readlinkSync(linkPath)) === resolvedTarget) return workspaceRoot
    unlinkSync(linkPath)
  }
  symlinkSync(resolvedTarget, linkPath, 'dir')
  return workspaceRoot
}

/**
 * Removes only the managed symlink container under ~/.cowoo/threads/{threadId}/workspace/.
 * Never deletes the user's real directory inside the project.
 */
export function removeLocalThreadWorkspace(paths: CowooPaths, threadId: string): void {
  const workspaceRoot = threadWorkspaceDir(paths, threadId)
  if (existsSync(workspaceRoot)) {
    rmSync(workspaceRoot, { recursive: true, force: true })
  }
}

export function listProjectSubdirectories(
  projectRoot: string,
  query?: string
): ProjectSubdirectory[] {
  if (!existsSync(projectRoot) || !statSync(projectRoot).isDirectory()) return []
  const canonicalRoot = realpathSync(resolve(projectRoot))
  const q = query?.trim().toLowerCase() ?? ''
  const visited = new Set<string>([canonicalRoot])
  const results: ProjectSubdirectory[] = []

  const walk = (dir: string, relPrefix: string, depth: number): void => {
    if (depth > MAX_SCAN_DEPTH || results.length >= MAX_SCAN_RESULTS) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    const subdirs = entries
      .filter((entry) => !entry.name.startsWith('.') && !IGNORED_SUBDIRS.has(entry.name))
      .toSorted((a, b) => a.name.localeCompare(b.name))

    for (const entry of subdirs) {
      if (results.length >= MAX_SCAN_RESULTS) return
      const fullPath = join(dir, entry.name)
      let isDir = entry.isDirectory()
      if (entry.isSymbolicLink()) {
        try {
          isDir = statSync(fullPath).isDirectory()
        } catch {
          continue
        }
      }
      if (!isDir) continue
      let canonicalChild: string
      try {
        canonicalChild = realpathSync(fullPath)
      } catch {
        continue
      }
      if (!isWithinRoot(canonicalRoot, canonicalChild) || visited.has(canonicalChild)) continue
      visited.add(canonicalChild)

      const subpath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
      if (!q || subpath.toLowerCase().includes(q)) {
        let itemCount = 0
        try {
          itemCount = readdirSync(fullPath).filter((name) => !name.startsWith('.')).length
        } catch {
          itemCount = 0
        }
        results.push({ subpath, itemCount })
      }
      walk(fullPath, subpath, depth + 1)
    }
  }

  walk(canonicalRoot, '', 1)
  return results
}

export interface InheritedProjectInstruction {
  readonly relativePath: string
  readonly content: string
}

/**
 * Reads AGENTS.md / CLAUDE.md from ancestor directories (projectRoot down to parent of subpath),
 * excluding the target subdirectory itself so engines don't see duplicate instructions.
 */
export function readInheritedProjectInstructions(
  projectRoot: string,
  subpath: string
): InheritedProjectInstruction[] {
  if (!existsSync(projectRoot)) return []
  const canonicalRoot = realpathSync(resolve(projectRoot))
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
      if (totalBytes >= MAX_TOTAL_INSTRUCTION_BYTES) return out
      const candidate = join(dirAbs, fileName)
      if (!existsSync(candidate)) continue
      try {
        const canonicalFile = realpathSync(candidate)
        if (!isWithinRoot(canonicalRoot, canonicalFile)) continue
        const info = statSync(canonicalFile)
        if (!info.isFile() || info.size === 0) continue
        const remaining = Math.min(
          MAX_INSTRUCTION_FILE_BYTES,
          MAX_TOTAL_INSTRUCTION_BYTES - totalBytes
        )
        const raw = readFileSync(canonicalFile, 'utf8')
        const trimmed = raw.trim()
        if (!trimmed) continue
        const clipped =
          Buffer.byteLength(trimmed, 'utf8') > remaining
            ? `${trimmed.slice(0, Math.max(0, remaining - 60))}\n...(truncated)`
            : trimmed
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
