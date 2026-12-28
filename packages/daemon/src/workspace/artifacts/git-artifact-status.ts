import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolveGitBinary } from '../git-command-runner.js'
import type { DiscoveredGitRepo } from '../git-repo-discovery.js'

const execFileAsync = promisify(execFile)

export interface ArtifactGitChange {
  repoPath: string
  relPath: string
  head: string
  kind: 'tracked' | 'untracked' | 'added' | 'deleted'
}

export async function readArtifactGitStatus(repo: DiscoveredGitRepo) {
  const result = await execFileAsync(
    await resolveGitBinary(),
    [
      '--no-optional-locks',
      '--literal-pathspecs',
      '-C',
      repo.repoPath,
      'status',
      '--porcelain=v2',
      '--branch',
      '--no-ahead-behind',
      '-z',
      '-uall',
      '--',
      repo.scopePathPrefix ?? '.'
    ],
    { timeout: 4_000, maxBuffer: 4 * 1024 * 1024 }
  ).catch(() => null)
  if (!result) return null
  const records = result.stdout.split('\0')
  const head = records
    .find((entry) => entry.startsWith('# branch.oid '))
    ?.slice('# branch.oid '.length)
  return head ? { head, entries: changedPaths(records) } : null
}

function* changedPaths(
  records: string[]
): Generator<{ path: string; kind: ArtifactGitChange['kind'] }> {
  for (let i = 0; i < records.length; i++) {
    const record = records[i]!
    if (record.startsWith('? ')) {
      yield { path: record.slice(2), kind: 'untracked' }
      continue
    }
    // Porcelain v2 has six metadata fields after XY, plus a score and a second path for renames.
    const rename = record.startsWith('2 ')
    const original = rename ? records[++i] : undefined
    const match = rename
      ? /^2 (..) (?:\S+ ){7}(.+)$/s.exec(record)
      : /^1 (..) (?:\S+ ){6}(.+)$/s.exec(record)
    if (!match) continue
    const xy = match[1]!
    if (original && xy.includes('R')) yield { path: original, kind: 'deleted' }
    yield {
      path: match[2]!,
      kind: xy.includes('D') ? 'deleted' : xy.startsWith('A') ? 'added' : 'tracked'
    }
  }
}
