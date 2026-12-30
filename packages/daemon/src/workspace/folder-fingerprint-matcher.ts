import { access, constants, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type {
  DroppedFolderFingerprint,
  Project,
  ProjectRepo,
  ResolvedProjectFolderMatch,
  ResolveLocalWorkspaceFolderResponse,
  ResolveLocalWorkspaceFolderErrorCode
} from '@cowoo/shared'
import { isWithinRoot } from './project-directory.js'
import { IGNORED_SUBDIRS, toPosix, validateRelativeSegments } from './thread-local-workspace.js'

const permissions = process.platform === 'win32' ? constants.R_OK : constants.R_OK | constants.X_OK
function failure(code: ResolveLocalWorkspaceFolderErrorCode): ResolveLocalWorkspaceFolderResponse {
  return { status: 'error', code, message: code.replaceAll('_', ' ') }
}
function describe(root: string, path: string) {
  const subpath = toPosix(relative(root, path))
  return {
    subpath,
    absolutePath: path,
    displayName: basename(path) || path,
    isProjectRoot: !subpath
  }
}
export async function resolveProjectFolderByPath(
  projectRoot: string,
  raw: string
): Promise<ResolveLocalWorkspaceFolderResponse> {
  try {
    const root = await realpath(projectRoot)
    let target: string
    try {
      target = isAbsolute(raw) ? raw : resolve(root, ...validateRelativeSegments(raw))
    } catch {
      return failure('outside_project')
    }
    const path = await realpath(target)
    if (!isWithinRoot(root, path)) return failure('outside_project')
    if (!(await stat(path)).isDirectory()) return failure('not_directory')
    await access(path, permissions)
    return { status: 'resolved', folder: describe(root, path) }
  } catch (error) {
    return failure(
      ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')
        ? 'not_found'
        : 'unreadable'
    )
  }
}

type Root = { root: string; maxDepth: number }
export async function folderSearchRoots(
  projects: readonly Project[],
  configured?: string
): Promise<Root[]> {
  const home = homedir()
  const paths = new Set(projects.flatMap((p) => p.repos.map((repo) => dirname(repo.path))))
  if (
    configured &&
    (await stat(configured).then(
      (s) => s.isDirectory(),
      () => false
    ))
  ) {
    paths.add(configured)
    paths.add(dirname(configured))
  }
  for (const dir of 'Desktop Documents Downloads Projects Workspace workspace code Code dev Dev repos Repos src git GitHub'.split(
    ' '
  ))
    paths.add(join(home, dir))
  paths.add(home)
  return [...paths].map((root) => ({ root, maxDepth: root === home ? 2 : 3 }))
}

const ignored = new Set([
  ...IGNORED_SUBDIRS,
  'Library',
  'Applications',
  '.Trash',
  '.cache',
  '.npm',
  '.pnpm-store',
  'AppData',
  '.cowoo'
])
const key = (name: string) =>
  process.platform === 'linux' ? name.normalize() : name.normalize().toLowerCase()
const noise = new Set(['.ds_store', 'thumbs.db', 'desktop.ini'])
const clean = (names: string[]) =>
  new Set(names.filter((n) => !noise.has(n.toLowerCase())).map(key))
const visible = (names: Set<string>) => [...names].filter((n) => !n.startsWith('.')).length

async function scan(
  roots: readonly Root[],
  folders: readonly DroppedFolderFingerprint[],
  boundary?: string
) {
  const deadline = performance.now() + (boundary ? 1500 : 1200)
  const limit = boundary ? 4000 : 3000
  const queries = folders.map((fp) => ({
    name: key(fp.name),
    children: clean(fp.childNames),
    git: fp.hasGit,
    exact: [] as ProjectRepo[],
    subset: [] as ProjectRepo[]
  }))
  const wanted = new Set(queries.map((q) => q.name))
  const visited = new Set<string>()
  const queue = roots
    .slice(0, limit)
    .map(({ root, maxDepth }) => ({ path: root, remaining: maxDepth }))
  for (let i = 0; i < queue.length && i < limit && performance.now() < deadline; i++) {
    const item = queue[i]!
    try {
      const path = await realpath(item.path)
      if (visited.has(path) || (boundary && !isWithinRoot(boundary, path))) continue
      visited.add(path)
      const name = basename(path)
      const matches = queries.filter((q) => q.name === key(name))
      if (!item.remaining && !matches.length) continue
      const entries = await readdir(path, { withFileTypes: true })
      if (matches.length) {
        await access(path, permissions)
        const children = clean(entries.map((e) => e.name))
        const isGit = await stat(join(path, '.git')).then(
          () => true,
          () => false
        )
        for (const q of matches) {
          if (q.git !== undefined && q.git !== isGit) continue
          if (![...q.children].every((n) => children.has(n))) continue
          const tier = visible(children) === visible(q.children) ? q.exact : q.subset
          tier.push({ name, path, isGit })
        }
      }
      if (!item.remaining) continue
      for (const entry of entries) {
        if (queue.length >= limit || performance.now() >= deadline) break
        if (!entry.isDirectory()) continue
        if ((item.remaining === 1 || ignored.has(entry.name)) && !wanted.has(key(entry.name)))
          continue
        queue.push({ path: join(path, entry.name), remaining: item.remaining - 1 })
      }
    } catch {
      continue
    }
  }
  return queries.map((q) => (q.exact.length ? q.exact : q.subset))
}
export async function resolveProjectFoldersByFingerprints(
  roots: readonly Root[],
  folders: readonly DroppedFolderFingerprint[]
): Promise<ResolvedProjectFolderMatch[]> {
  const hits = await scan(roots, folders)
  return hits.map((list, i) => ({
    name: folders[i]!.name,
    status: list.length > 1 ? 'ambiguous' : list.length ? 'resolved' : 'not_found',
    candidates: list.slice(0, 20)
  }))
}
export async function resolveProjectFolderByFingerprint(
  projectRoot: string,
  fp: DroppedFolderFingerprint
): Promise<ResolveLocalWorkspaceFolderResponse> {
  const root = await realpath(projectRoot).catch(() => null)
  if (!root) return failure('unreadable')
  const [hits] = await scan([{ root, maxDepth: 6 }], [fp], root)
  if (!hits?.length) return failure('outside_project')
  const candidates = hits
    .map((h) => describe(root, h.path))
    .toSorted(
      (a, b) =>
        a.subpath.split('/').length - b.subpath.split('/').length ||
        a.subpath.localeCompare(b.subpath)
    )
    .slice(0, 20)
  return candidates.length === 1
    ? { status: 'resolved', folder: candidates[0]! }
    : { status: 'ambiguous', candidates }
}
