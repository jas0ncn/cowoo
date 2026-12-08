import type { FileGitBlameResponse, GitBlameCommit } from '@cowoo/shared'
import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { dirname, isAbsolute, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { resolveGitBinary } from './git-command-runner.js'
import { fileWorkspace, resolveWorkspaceFileCanonicalPath } from './workspace-file-browser.js'

const execFileAsync = promisify(execFile)
const UNCOMMITTED_HASH = '0000000000000000000000000000000000000000'
const UNCOMMITTED_HASH_RE = /^0+$/
// Supports both SHA-1 (40 hex) and SHA-256 (64 hex) Git repositories.
const BLAME_HEADER_RE = /^([0-9a-f]{40,64})\s+\d+\s+(\d+)(?:\s+\d+)?$/

type FileWorkspace = ReturnType<typeof fileWorkspace>

async function runGitAsync(cwd: string, args: readonly string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      await resolveGitBinary(),
      ['--literal-pathspecs', '-C', cwd, ...args],
      {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        timeout: 10_000
      }
    )
    return stdout
  } catch {
    return null
  }
}

export function parseGitBlamePorcelain(output: string): {
  commits: Record<string, GitBlameCommit>
  lines: string[]
} {
  const commits: Record<string, GitBlameCommit> = {}
  const lines: string[] = []
  if (!output) return { commits, lines }

  let activeHash: string | null = null
  let activeLine = 0

  for (const rawLine of output.split(/\r?\n/)) {
    if (rawLine.startsWith('\t')) {
      if (activeHash && activeLine > 0) {
        lines[activeLine - 1] = activeHash
      }
      activeHash = null
      activeLine = 0
      continue
    }

    if (!activeHash) {
      const match = BLAME_HEADER_RE.exec(rawLine)
      if (!match) continue
      activeHash = match[1]!
      activeLine = Number(match[2]!)
      if (!commits[activeHash]) {
        const uncommitted = UNCOMMITTED_HASH_RE.test(activeHash)
        commits[activeHash] = {
          hash: activeHash,
          shortHash: uncommitted ? '' : activeHash.slice(0, 7),
          author: '',
          authorEmail: '',
          authorTime: 0,
          summary: '',
          uncommitted
        }
      }
      continue
    }

    const commit = commits[activeHash]
    if (!commit) continue
    if (rawLine.startsWith('author ')) {
      commit.author = rawLine.slice('author '.length)
    } else if (rawLine.startsWith('author-mail ')) {
      commit.authorEmail = rawLine.slice('author-mail '.length).replace(/^<|>$/g, '')
    } else if (rawLine.startsWith('author-time ')) {
      const parsed = Number.parseInt(rawLine.slice('author-time '.length), 10)
      if (Number.isFinite(parsed) && parsed >= 0) commit.authorTime = parsed
    } else if (rawLine.startsWith('summary ')) {
      commit.summary = rawLine.slice('summary '.length)
    }
  }

  return { commits, lines: lines.map((hash) => hash ?? UNCOMMITTED_HASH) }
}

export async function getWorkspaceFileBlame(
  workspace: FileWorkspace,
  path: string
): Promise<FileGitBlameResponse> {
  const canonical = await resolveWorkspaceFileCanonicalPath(workspace, path)
  const fileDir = dirname(canonical)
  const rawTopLevel = await runGitAsync(fileDir, ['rev-parse', '--show-toplevel'])
  if (!rawTopLevel?.trim()) {
    return { isGitRepo: false, tracked: false, commits: {}, lines: [] }
  }

  const repoRoot = await realpath(rawTopLevel.trim()).catch(() => rawTopLevel.trim())
  const relPath = relative(repoRoot, canonical)
  if (!relPath || relPath.startsWith(`..${sep}`) || relPath === '..' || isAbsolute(relPath)) {
    return { isGitRepo: false, tracked: false, commits: {}, lines: [] }
  }
  const posixRelPath = relPath.replace(/\\/g, '/')

  const trackedOut = await runGitAsync(repoRoot, [
    'ls-files',
    '--error-unmatch',
    '--',
    posixRelPath
  ])
  if (trackedOut === null) {
    return { isGitRepo: true, tracked: false, commits: {}, lines: [] }
  }

  const blameOut = await runGitAsync(repoRoot, ['blame', '--porcelain', '--', posixRelPath])
  if (blameOut === null) {
    return { isGitRepo: true, tracked: false, commits: {}, lines: [] }
  }

  const parsed = parseGitBlamePorcelain(blameOut)
  return {
    isGitRepo: true,
    tracked: true,
    commits: parsed.commits,
    lines: parsed.lines
  }
}
