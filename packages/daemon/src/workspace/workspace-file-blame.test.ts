import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { getWorkspaceFileBlame, parseGitBlamePorcelain } from './workspace-file-blame.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function git(cwd: string, args: string[], env?: Record<string, string>): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env }
  })
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('parseGitBlamePorcelain', () => {
  it('parses committed and uncommitted lines with deduplicated commit metadata', () => {
    const sample = [
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 1 1 2',
      'author Alice Dev',
      'author-mail <alice@example.com>',
      'author-time 1700000000',
      'author-tz +0800',
      'summary feat: initial line',
      'filename demo.ts',
      '\tconst a = 1',
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 2 2',
      '\tconst b = 2',
      '0000000000000000000000000000000000000000 3 3 1',
      'author Not Committed Yet',
      'author-mail <not.committed.yet>',
      'author-time 1700000100',
      'author-tz +0800',
      'summary Version of demo.ts from index',
      'filename demo.ts',
      '\tconst c = 3'
    ].join('\n')

    const parsed = parseGitBlamePorcelain(sample)
    expect(parsed.lines).toEqual([
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      '0000000000000000000000000000000000000000'
    ])
    expect(parsed.commits['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']).toEqual({
      hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      shortHash: 'aaaaaaa',
      author: 'Alice Dev',
      authorEmail: 'alice@example.com',
      authorTime: 1700000000,
      summary: 'feat: initial line',
      uncommitted: false
    })
    expect(parsed.commits['0000000000000000000000000000000000000000']?.uncommitted).toBe(true)
    expect(parsed.commits['0000000000000000000000000000000000000000']?.shortHash).toBe('')
  })

  it('parses SHA-256 (64-hex) commit hashes and 64-zero uncommitted hashes', () => {
    const sha256 = '68954f8d2fb0010925a16058bed0b8f17edff98f4213c42d4ea741dc61422edc'
    const zero256 = '0'.repeat(64)
    const sample = [
      `${sha256} 1 1 1`,
      'author jas0ncn',
      'author-mail <jas0ncn@example.com>',
      'author-time 1796143374',
      'summary docs: sha256 commit',
      'filename AGENTS.md',
      '\t# Title',
      `${zero256} 2 2 1`,
      'author Not Committed Yet',
      'author-mail <not.committed.yet>',
      'author-time 1796143380',
      'summary Version of AGENTS.md from index',
      'filename AGENTS.md',
      '\tlocal edit'
    ].join('\n')

    const parsed = parseGitBlamePorcelain(sample)
    expect(parsed.lines).toEqual([sha256, zero256])
    expect(parsed.commits[sha256]?.shortHash).toBe('68954f8')
    expect(parsed.commits[sha256]?.uncommitted).toBe(false)
    expect(parsed.commits[zero256]?.uncommitted).toBe(true)
    expect(parsed.commits[zero256]?.shortHash).toBe('')
  })
})

describe('getWorkspaceFileBlame', () => {
  it('resolves per-line committers, uncommitted edits, untracked files, and non-git directories', async () => {
    const repoDir = makeTempDir('cowoo-blame-repo-')
    git(repoDir, ['init', '-b', 'main'])

    const filePath = join(repoDir, 'app.ts')
    writeFileSync(filePath, 'line 1\nline 2\nline 3\n', 'utf8')
    git(repoDir, ['add', 'app.ts'])
    git(repoDir, ['commit', '-m', 'feat: add app'], {
      GIT_AUTHOR_NAME: 'Alice',
      GIT_AUTHOR_EMAIL: 'alice@cowoo.dev',
      GIT_COMMITTER_NAME: 'Alice',
      GIT_COMMITTER_EMAIL: 'alice@cowoo.dev'
    })

    writeFileSync(filePath, 'line 1\nline 2 by bob\nline 3\n', 'utf8')
    git(repoDir, ['add', 'app.ts'])
    git(repoDir, ['commit', '-m', 'fix: update line 2'], {
      GIT_AUTHOR_NAME: 'Bob',
      GIT_AUTHOR_EMAIL: 'bob@cowoo.dev',
      GIT_COMMITTER_NAME: 'Bob',
      GIT_COMMITTER_EMAIL: 'bob@cowoo.dev'
    })

    // Add a local uncommitted edit on line 3
    writeFileSync(filePath, 'line 1\nline 2 by bob\nline 3 local edit\n', 'utf8')

    // Also create an untracked file
    const untrackedPath = join(repoDir, 'new.ts')
    writeFileSync(untrackedPath, 'export const draft = true\n', 'utf8')

    const workspace = {
      root: repoDir,
      mounts: [{ name: 'repo', path: repoDir }]
    }

    const blame = await getWorkspaceFileBlame(workspace, 'repo/app.ts')
    expect(blame.isGitRepo).toBe(true)
    expect(blame.tracked).toBe(true)
    expect(blame.lines).toHaveLength(3)

    const line1Commit = blame.commits[blame.lines[0]!]!
    const line2Commit = blame.commits[blame.lines[1]!]!
    const line3Commit = blame.commits[blame.lines[2]!]!
    expect(line1Commit.author).toBe('Alice')
    expect(line1Commit.summary).toBe('feat: add app')
    expect(line1Commit.uncommitted).toBe(false)
    expect(line2Commit.author).toBe('Bob')
    expect(line2Commit.summary).toBe('fix: update line 2')
    expect(line2Commit.uncommitted).toBe(false)
    expect(line3Commit.uncommitted).toBe(true)

    const untrackedBlame = await getWorkspaceFileBlame(workspace, 'repo/new.ts')
    expect(untrackedBlame.isGitRepo).toBe(true)
    expect(untrackedBlame.tracked).toBe(false)

    const nonGitDir = makeTempDir('cowoo-blame-nongit-')
    const plainFile = join(nonGitDir, 'notes.txt')
    writeFileSync(plainFile, 'hello\n', 'utf8')
    const nonGitBlame = await getWorkspaceFileBlame(
      { root: nonGitDir, mounts: [{ name: 'plain', path: nonGitDir }] },
      'plain/notes.txt'
    )
    expect(nonGitBlame.isGitRepo).toBe(false)
    expect(nonGitBlame.tracked).toBe(false)
  })
})
