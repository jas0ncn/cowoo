import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { searchMentionPaths } from './workspace-mention-search.js'

it('shows direct children before search, then independently caps nested folder and file matches', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-mention-paths-'))
  const workspace = { root, mounts: [{ name: 'repo', path: root, isGit: false }] }
  try {
    await mkdir(join(root, 'src'))
    await writeFile(join(root, 'README.md'), '')
    await Promise.all(
      Array.from({ length: 25 }, async (_, i) => {
        await mkdir(join(root, 'src', `match-${i}`))
        await writeFile(join(root, 'src', `match-${i}.ts`), '')
      })
    )
    expect(await searchMentionPaths(workspace, '')).toEqual([
      { kind: 'folder', path: 'repo/src' },
      { kind: 'file', path: 'repo/README.md' }
    ])
    const matches = await searchMentionPaths(workspace, 'match-')
    expect(matches.map((item) => item.kind)).toEqual([
      ...Array(20).fill('folder'),
      ...Array(20).fill('file')
    ])
    expect(matches.every((item) => item.path.startsWith('repo/src/match-'))).toBe(true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('avoids infinite loops on cyclic symlinks during search', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-mention-cycle-'))
  const workspace = { root, mounts: [{ name: 'repo', path: root, isGit: false }] }
  try {
    await mkdir(join(root, 'nested'))
    await symlink(root, join(root, 'nested', 'loop'), 'dir')
    await writeFile(join(root, 'nested', 'target.ts'), '')
    const matches = await searchMentionPaths(workspace, 'target')
    expect(matches).toEqual([{ kind: 'file', path: 'repo/nested/target.ts' }])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('searches symlinked git repositories inside a non-git workspace by path', async () => {
  const base = await mkdtemp(join(tmpdir(), 'cowoo-mention-symlink-'))
  const root = join(base, 'workspace')
  const repo = join(base, 'adk-server-go')
  const workspace = { root, mounts: [{ name: 'workspace', path: root, isGit: false }] }
  try {
    await mkdir(join(root, 'repos'), { recursive: true })
    await mkdir(join(repo, 'internal', 'services', 'agentossource'), { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: repo })
    await writeFile(join(repo, 'internal', 'services', 'agentossource', 'source.go'), '')
    await symlink(repo, join(root, 'repos', 'adk-server-go'), 'dir')

    const matches = await searchMentionPaths(workspace, 'internal/services/agentos')
    expect(matches).toContainEqual({
      kind: 'folder',
      path: 'workspace/repos/adk-server-go/internal/services/agentossource'
    })
    expect(matches).toContainEqual({
      kind: 'file',
      path: 'workspace/repos/adk-server-go/internal/services/agentossource/source.go'
    })
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

it('respects root, nested, and negated gitignore rules inside git repositories', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-mention-gitignore-'))
  const workspace = { root, mounts: [{ name: 'repo', path: root, isGit: true }] }
  try {
    execFileSync('git', ['init', '-q'], { cwd: root })
    await writeFile(join(root, '.gitignore'), 'dist/\n*.log\n!important.log\n')
    await mkdir(join(root, 'dist'))
    await writeFile(join(root, 'dist', 'bundle.js'), '')
    await writeFile(join(root, 'debug.log'), '')
    await writeFile(join(root, 'important.log'), '')
    await mkdir(join(root, 'src', 'generated'), { recursive: true })
    await writeFile(join(root, 'src', '.gitignore'), 'generated/\n')
    await writeFile(join(root, 'src', 'app.ts'), '')
    await writeFile(join(root, 'src', 'generated', 'schema.ts'), '')

    expect(await searchMentionPaths(workspace, '')).toEqual([
      { kind: 'folder', path: 'repo/src' },
      { kind: 'file', path: 'repo/.gitignore' },
      { kind: 'file', path: 'repo/important.log' }
    ])

    expect(await searchMentionPaths(workspace, 'log')).toEqual([
      { kind: 'file', path: 'repo/important.log' }
    ])
    expect(await searchMentionPaths(workspace, 'bundle')).toEqual([])
    expect(await searchMentionPaths(workspace, 'generated')).toEqual([])
    expect(await searchMentionPaths(workspace, 'schema')).toEqual([])
    expect(await searchMentionPaths(workspace, 'app')).toEqual([
      { kind: 'file', path: 'repo/src/app.ts' }
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
