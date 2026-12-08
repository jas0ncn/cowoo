import type { GitFileStatus, Project, Thread } from '@cowoo/shared'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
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

export function resolveGitBinary(): string {
  if (cachedGitBinary) return cachedGitBinary
  for (const candidate of gitCandidates) {
    if (candidate !== 'git' && !existsSync(candidate)) continue
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore', timeout: 3_000 })
      cachedGitBinary = candidate
      return candidate
    } catch {
      // Fall through when macOS /usr/bin/git shim fails due to a broken Xcode path.
    }
  }
  return 'git'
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
  args: readonly string[]
): Promise<string | null> {
  try {
    const gitBinary = cachedGitBinary ?? (await (gitBinaryLookup ??= findGitBinaryAsync()))
    const { stdout } = await execFileAsync(
      gitBinary,
      ['--no-optional-locks', '--literal-pathspecs', '-C', repoPath, ...args],
      { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
    )
    return stdout
  } catch {
    return null
  }
}

export function runGitSafe(repoPath: string, args: readonly string[]): string | null {
  try {
    return execFileSync(resolveGitBinary(), ['--literal-pathspecs', '-C', repoPath, ...args], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe']
    })
  } catch {
    return null
  }
}

export function runGitChecked(repoPath: string, args: readonly string[]): string {
  try {
    return execFileSync(resolveGitBinary(), ['--literal-pathspecs', '-C', repoPath, ...args], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe']
    })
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

export function findTargetRepo(
  project: Project,
  thread: Thread,
  repoId: string
): DiscoveredGitRepo {
  const target = resolveThreadGitTargets(project, thread).find((repo) => repo.repoId === repoId)
  if (!target) {
    throw new Error(`Repository "${repoId}" is not available in this thread workspace.`)
  }
  if (!existsSync(target.repoPath)) {
    throw new Error(`Repository folder does not exist: ${target.repoName}`)
  }
  return target
}

export function mapSingleStatusCode(code: string): GitFileStatus {
  if (code === '?') return 'untracked'
  if (code === 'R' || code === 'C') return 'renamed'
  if (code === 'D') return 'deleted'
  if (code === 'A') return 'added'
  return 'modified'
}
