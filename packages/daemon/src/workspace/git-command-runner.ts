import type { GitFileStatus, Project, Thread } from '@cowoo/shared'
import { execFile } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { access } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { resolveThreadGitTargets, type DiscoveredGitRepo } from './git-repo-discovery.js'

const execFileAsync = promisify(execFile)
const gitCandidates =
  process.platform === 'darwin'
    ? [
        'git',
        '/opt/homebrew/bin/git',
        '/usr/local/bin/git',
        '/Library/Developer/CommandLineTools/usr/bin/git'
      ]
    : ['git']
let cachedGitBinary: string | null = null
let gitBinaryLookup: Promise<string> | undefined

export async function resolveGitBinary(): Promise<string> {
  return cachedGitBinary ?? (await (gitBinaryLookup ??= findGitBinaryAsync()))
}

async function findGitBinaryAsync(): Promise<string> {
  for (const candidate of gitCandidates) {
    try {
      await execFileAsync(candidate, ['--version'], { timeout: 3_000 })
      cachedGitBinary = candidate
      return candidate
    } catch {
      // Fall through when macOS /usr/bin/git shim fails due to a broken Xcode path.
    }
  }
  gitBinaryLookup = undefined
  return 'git'
}

export async function runGitReadOnly(
  repoPath: string,
  args: readonly string[],
  maxBuffer = 8 * 1024 * 1024,
  timeout?: number
): Promise<string | null> {
  try {
    const gitBinary = await resolveGitBinary()
    const command = execFileAsync(
      gitBinary,
      ['--no-optional-locks', '--literal-pathspecs', '-C', repoPath, ...args],
      { encoding: 'utf8', maxBuffer, ...(timeout ? { timeout } : {}) }
    )
    command.child.stdin?.end()
    return (await command).stdout
  } catch {
    return null
  }
}

export async function runGitChecked(repoPath: string, args: readonly string[]): Promise<string> {
  try {
    const command = execFileAsync(
      await resolveGitBinary(),
      ['--literal-pathspecs', '-C', repoPath, ...args],
      { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
    )
    command.child.stdin?.end()
    return (await command).stdout
  } catch (error) {
    const err = error as { stderr?: string | Buffer; message?: string }
    const detail =
      typeof err.stderr === 'string'
        ? err.stderr.trim()
        : err.stderr instanceof Buffer
          ? err.stderr.toString('utf8').trim()
          : (err.message ?? 'Git command failed')
    throw new Error(detail || 'Git command failed', { cause: error })
  }
}

function isInsideRoot(rootReal: string, candidateReal: string): boolean {
  const rel = relative(rootReal, candidateReal)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function assertParentRealpathInsideRepo(repoPath: string, relFilePath: string): void {
  const repoReal = realpathSync(resolve(repoPath))
  let cursor = dirname(resolve(repoReal, relFilePath))
  while (!existsSync(cursor)) {
    const parent = dirname(cursor)
    if (parent === cursor) break
    cursor = parent
  }
  if (existsSync(cursor) && !isInsideRoot(repoReal, realpathSync(cursor))) {
    throw new Error(`File path escapes repository boundary via symlink: ${relFilePath}`)
  }
}

export function normalizeAndValidateRepoPath(repoPath: string, rawFilePath: string): string {
  if (!rawFilePath || rawFilePath.includes('\0')) {
    throw new Error('Invalid repository file path.')
  }
  const normalized = rawFilePath.replace(/\\/g, '/').replace(/^\.\//, '')
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Unsafe repository file path: ${rawFilePath}`)
  }
  const repoRoot = resolve(repoPath)
  const resolved = resolve(repoRoot, normalized)
  const rel = relative(repoRoot, resolved)
  if (
    !rel ||
    rel.startsWith('..') ||
    isAbsolute(rel) ||
    rel === '.git' ||
    rel.startsWith('.git/')
  ) {
    throw new Error(`File path escapes repository boundary: ${rawFilePath}`)
  }
  const posixRel = rel.replace(/\\/g, '/')
  assertParentRealpathInsideRepo(repoPath, posixRel)
  return posixRel
}

export async function findTargetRepo(
  project: Project,
  thread: Thread,
  repoId: string
): Promise<DiscoveredGitRepo> {
  const target = (await resolveThreadGitTargets(project, thread)).find(
    (repo) => repo.repoId === repoId
  )
  if (!target) {
    throw new Error(`Repository "${repoId}" is not available in this thread workspace.`)
  }
  await access(target.repoPath).catch(() => {
    throw new Error(`Repository folder does not exist: ${target.repoName}`)
  })
  return target
}

const pendingGitMutations = new Map<string, Promise<unknown>>()

export async function withGitMutation<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = pendingGitMutations.get(key) ?? Promise.resolve()
  const current = previous.then(run, run)
  pendingGitMutations.set(key, current)
  try {
    return await current
  } finally {
    if (pendingGitMutations.get(key) === current) pendingGitMutations.delete(key)
  }
}

export function mapSingleStatusCode(code: string): GitFileStatus {
  if (code === '?') return 'untracked'
  if (code === 'R' || code === 'C') return 'renamed'
  if (code === 'D') return 'deleted'
  if (code === 'A') return 'added'
  return 'modified'
}
