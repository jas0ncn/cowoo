import { lstat, mkdir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path'
import { threadWorkspaceDir, type CowooPaths } from '../paths/cowoo-paths.js'
import { isWithinRoot } from './project-directory.js'
import { toPosix, validateRelativeSegments } from './thread-local-workspace.js'
import {
  checkWorkspaceDirectoryAsync,
  ensureWorkspaceMountAsync,
  removeStaleWorkspaceMountsAsync
} from './workspace-mount.js'

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw error
  }
}

export interface PlannedLocalThreadSubpath {
  readonly subpath?: string
  readonly createDir?: string
}

/**
 * Async validation for a Local thread subdirectory inside projectRoot.
 * In 'create' mode, returns `createDir` without touching disk so callers can
 * materialize the directory only after the DB transaction commits.
 */
export async function planLocalThreadSubpathAsync(
  projectRoot: string,
  rawPath: string,
  mode: 'existing' | 'create'
): Promise<PlannedLocalThreadSubpath> {
  const canonicalRoot = await realpath(resolve(projectRoot))
  const trimmed = rawPath.trim()
  if (!trimmed) throw new Error('Folder path is required.')

  let targetAbs: string
  if (isAbsolute(trimmed)) {
    targetAbs = resolve(trimmed)
  } else {
    const segments = validateRelativeSegments(trimmed)
    if (segments.length === 0) return {}
    targetAbs = resolve(canonicalRoot, ...segments)
  }

  if (mode === 'existing') {
    if (!(await pathExists(targetAbs))) {
      throw new Error('Selected folder does not exist.')
    }
    if (!(await stat(targetAbs)).isDirectory()) {
      throw new Error('Selected path is not a folder.')
    }
    const canonicalTarget = await realpath(targetAbs)
    if (!isWithinRoot(canonicalRoot, canonicalTarget)) {
      throw new Error('Selected folder must be inside the current project directory.')
    }
    const rel = relative(canonicalRoot, canonicalTarget)
    return rel ? { subpath: toPosix(rel) } : {}
  }

  let probe = targetAbs
  while (!(await pathExists(probe))) {
    try {
      const probeStat = await lstat(probe)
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
  if (!(await pathExists(probe)) || !isWithinRoot(canonicalRoot, await realpath(probe))) {
    throw new Error('New folder must be created inside the current project directory.')
  }
  if (await pathExists(targetAbs)) {
    if (!(await stat(targetAbs)).isDirectory()) {
      throw new Error('A file with that name already exists at the target path.')
    }
    const canonicalExisting = await realpath(targetAbs)
    if (!isWithinRoot(canonicalRoot, canonicalExisting)) {
      throw new Error('Target folder escapes the current project directory.')
    }
    const rel = relative(canonicalRoot, canonicalExisting)
    return rel ? { subpath: toPosix(rel) } : {}
  }
  if (probe !== targetAbs && !(await stat(probe)).isDirectory()) {
    throw new Error('A file with that name already exists at the target path.')
  }

  const canonicalProbe = await realpath(probe)
  const plannedAbs = resolve(canonicalProbe, relative(probe, targetAbs))
  if (!isWithinRoot(canonicalRoot, plannedAbs)) {
    throw new Error('Created folder escapes the current project directory.')
  }
  const rel = relative(canonicalRoot, plannedAbs)
  return rel ? { subpath: toPosix(rel), createDir: plannedAbs } : {}
}

export async function planThreadCreateLocalSubpathAsync(
  project: {
    readonly defaultWorkspaceMode: string
    readonly repos: readonly { readonly path: string }[]
  },
  input: {
    readonly workspaceMode?: string
    readonly localWorkspace?: { readonly mode: 'existing' | 'create'; readonly path: string }
  }
): Promise<PlannedLocalThreadSubpath> {
  if (!input.localWorkspace) return {}
  const effectiveMode = input.workspaceMode ?? project.defaultWorkspaceMode
  if (effectiveMode !== 'local') {
    throw new Error('Custom thread directories are only supported in local workspace mode.')
  }
  const rootRepo = project.repos[0]
  if (!rootRepo) {
    throw new Error('Link a project folder before selecting a thread directory.')
  }
  return planLocalThreadSubpathAsync(
    rootRepo.path,
    input.localWorkspace.path,
    input.localWorkspace.mode
  )
}

async function assertTargetAncestorWithinRoot(
  projectRoot: string,
  targetAbsPath: string
): Promise<void> {
  const canonicalRoot = await realpath(resolve(projectRoot))
  const resolvedTarget = resolve(targetAbsPath)
  let probe = resolvedTarget
  while (!(await pathExists(probe))) {
    try {
      const probeStat = await lstat(probe)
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
  if (!(await pathExists(probe))) {
    throw new Error('Target folder escapes the current project directory.')
  }
  const canonicalProbe = await realpath(probe)
  if (
    !isWithinRoot(canonicalRoot, canonicalProbe) ||
    !isWithinRoot(canonicalRoot, resolve(canonicalProbe, relative(probe, resolvedTarget)))
  ) {
    throw new Error('Target folder escapes the current project directory.')
  }
}

export async function resolveLocalThreadSubpathAsync(
  projectRoot: string,
  rawPath: string,
  mode: 'existing' | 'create'
): Promise<string | undefined> {
  const planned = await planLocalThreadSubpathAsync(projectRoot, rawPath, mode)
  if (planned.createDir) {
    await assertTargetAncestorWithinRoot(projectRoot, planned.createDir)
    await mkdir(planned.createDir, { recursive: true })
    const canonicalRoot = await realpath(resolve(projectRoot))
    const canonicalCreated = await realpath(planned.createDir)
    if (!isWithinRoot(canonicalRoot, canonicalCreated)) {
      throw new Error('Created folder escapes the current project directory.')
    }
    const rel = relative(canonicalRoot, canonicalCreated)
    return rel ? toPosix(rel) : undefined
  }
  return planned.subpath
}

export async function ensureLocalThreadWorkspaceAsync(
  paths: CowooPaths,
  threadId: string,
  targetAbsPath: string,
  mountName?: string,
  createTarget = false,
  projectRoot?: string
): Promise<string> {
  if (projectRoot) {
    await assertTargetAncestorWithinRoot(projectRoot, targetAbsPath)
  }
  if (createTarget) {
    await mkdir(targetAbsPath, { recursive: true })
  }
  if (projectRoot) {
    const canonicalRoot = await realpath(resolve(projectRoot))
    const canonicalTarget = await realpath(targetAbsPath)
    if (!isWithinRoot(canonicalRoot, canonicalTarget)) {
      throw new Error('Target folder escapes the current project directory.')
    }
  }
  const workspaceRoot = threadWorkspaceDir(paths, threadId)
  await checkWorkspaceDirectoryAsync(paths.rootDir, workspaceRoot, true)
  const linkName = mountName || basename(targetAbsPath)
  await ensureWorkspaceMountAsync(paths.rootDir, workspaceRoot, linkName, targetAbsPath)
  await removeStaleWorkspaceMountsAsync(workspaceRoot, [linkName])
  return workspaceRoot
}
