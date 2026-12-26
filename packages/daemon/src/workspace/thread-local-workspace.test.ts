import { execFileSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Project, Thread } from '@cowoo/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveCowooPaths, threadWorkspaceDir } from '../paths/cowoo-paths.js'
import { collectThreadGitStatus } from './thread-git-review.js'
import { checkWorkspaceDirectoryAsync } from './workspace-mount.js'
import {
  ensureLocalThreadWorkspaceAsync,
  planThreadCreateLocalSubpathAsync
} from './thread-local-workspace-async.js'
import {
  ensureLocalThreadWorkspace,
  listProjectSubdirectories,
  readInheritedProjectInstructions,
  removeLocalThreadWorkspace,
  resolveLocalThreadSubpath
} from './thread-local-workspace.js'
import { fileWorkspace } from './thread-workspace.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('thread-local-workspace', () => {
  it('validates existing and newly created subdirectories strictly inside project root', () => {
    const base = makeTempDir('cowoo-local-ws-')
    const projectRoot = join(base, 'proj')
    const outsideDir = join(base, 'outside')
    mkdirSync(join(projectRoot, 'apps', 'desktop'), { recursive: true })
    mkdirSync(outsideDir, { recursive: true })
    symlinkSync(
      outsideDir,
      join(projectRoot, 'escape-link'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )

    expect(resolveLocalThreadSubpath(projectRoot, 'apps/desktop', 'existing')).toBe('apps/desktop')
    expect(
      resolveLocalThreadSubpath(projectRoot, join(projectRoot, 'apps/desktop'), 'existing')
    ).toBe('apps/desktop')
    // Picking project root itself normalizes to undefined (default project workspace).
    expect(resolveLocalThreadSubpath(projectRoot, projectRoot, 'existing')).toBeUndefined()

    expect(() => resolveLocalThreadSubpath(projectRoot, outsideDir, 'existing')).toThrow(
      /inside the current project/i
    )
    expect(() => resolveLocalThreadSubpath(projectRoot, '../outside', 'existing')).toThrow(
      /invalid characters or traversal/i
    )
    expect(() => resolveLocalThreadSubpath(projectRoot, 'escape-link', 'existing')).toThrow(
      /inside the current project/i
    )

    // Create mode creates nested subdirectories inside project root and reuses existing ones.
    expect(resolveLocalThreadSubpath(projectRoot, 'research/video', 'create')).toBe(
      'research/video'
    )
    expect(existsSync(join(projectRoot, 'research', 'video'))).toBe(true)
    expect(resolveLocalThreadSubpath(projectRoot, 'research/video', 'create')).toBe(
      'research/video'
    )

    expect(() => resolveLocalThreadSubpath(projectRoot, '../evil', 'create')).toThrow(
      /invalid characters or traversal/i
    )
    expect(() => resolveLocalThreadSubpath(projectRoot, 'escape-link/nested', 'create')).toThrow(
      /inside the current project/i
    )
  })

  it('normalizes leading ./ and rejects dot-only, invalid, file-collision, and dangling-symlink paths', async () => {
    const base = makeTempDir('cowoo-local-edge-')
    const projectRoot = join(base, 'proj')
    mkdirSync(join(projectRoot, 'apps', 'desktop'), { recursive: true })
    writeFileSync(join(projectRoot, 'notes.txt'), 'regular file')
    symlinkSync(join(base, 'non-existent-target'), join(projectRoot, 'dangling-link'))

    expect(resolveLocalThreadSubpath(projectRoot, './apps/desktop', 'existing')).toBe(
      'apps/desktop'
    )
    expect(resolveLocalThreadSubpath(projectRoot, './apps/desktop/', 'existing')).toBe(
      'apps/desktop'
    )
    expect(resolveLocalThreadSubpath(projectRoot, '.\\apps\\desktop', 'existing')).toBe(
      'apps/desktop'
    )
    expect(resolveLocalThreadSubpath(projectRoot, './workspaces/q2/', 'create')).toBe(
      'workspaces/q2'
    )
    expect(existsSync(join(projectRoot, 'workspaces', 'q2'))).toBe(true)

    for (const invalid of [
      '.',
      './',
      '././',
      './.',
      './../outside',
      'apps/./desktop',
      'apps//desktop',
      'apps/bad:name',
      'apps/bad\x01name'
    ]) {
      expect(() => resolveLocalThreadSubpath(projectRoot, invalid, 'existing'), invalid).toThrow(
        /invalid characters or traversal/i
      )
      expect(() => resolveLocalThreadSubpath(projectRoot, invalid, 'create'), invalid).toThrow(
        /invalid characters or traversal/i
      )
    }

    expect(() => resolveLocalThreadSubpath(projectRoot, '   ', 'existing')).toThrow(
      /folder path is required/i
    )
    expect(() => resolveLocalThreadSubpath(projectRoot, 'notes.txt', 'create')).toThrow(
      /file with that name already exists/i
    )
    expect(() => resolveLocalThreadSubpath(projectRoot, 'notes.txt/nested', 'create')).toThrow(
      /file with that name already exists/i
    )
    expect(() => resolveLocalThreadSubpath(projectRoot, 'dangling-link', 'create')).toThrow(
      /broken symbolic link/i
    )
    expect(() => resolveLocalThreadSubpath(projectRoot, 'dangling-link/nested', 'create')).toThrow(
      /broken symbolic link/i
    )
    expect(await readInheritedProjectInstructions(projectRoot, '   ')).toEqual([])
  })

  it('provisions managed symlink workspace and never deletes real project folder on cleanup', () => {
    const base = makeTempDir('cowoo-local-link-')
    const paths = resolveCowooPaths(join(base, 'cowoo-home'))
    const projectRoot = join(base, 'my-proj')
    const targetDir = join(projectRoot, 'research', 'video')
    mkdirSync(targetDir, { recursive: true })
    writeFileSync(join(targetDir, 'notes.md'), 'keep me')

    const wsRoot = ensureLocalThreadWorkspace(paths, 'thread-1', targetDir, 'video')
    expect(wsRoot).toBe(threadWorkspaceDir(paths, 'thread-1'))
    const linkPath = join(wsRoot, 'video')
    expect(lstatSync(linkPath).isSymbolicLink()).toBe(true)
    expect(realpathSync(linkPath)).toBe(realpathSync(targetDir))

    removeLocalThreadWorkspace(paths, 'thread-1')
    expect(existsSync(wsRoot)).toBe(false)
    expect(existsSync(join(targetDir, 'notes.md'))).toBe(true)
  })

  it('rejects a redirected workspace container and leaves its target alone', () => {
    const base = makeTempDir('cowoo-local-redirect-')
    const paths = resolveCowooPaths(join(base, 'cowoo-home'))
    const target = join(base, 'repo')
    mkdirSync(target)
    writeFileSync(join(target, 'notes.md'), 'keep me')
    const workspace = threadWorkspaceDir(paths, 'thread-1')
    mkdirSync(join(workspace, '..'), { recursive: true })
    symlinkSync(target, workspace, process.platform === 'win32' ? 'junction' : 'dir')

    expect(() => ensureLocalThreadWorkspace(paths, 'thread-1', target, 'repo')).toThrow(
      'Workspace path must be a real directory.'
    )
    expect(() => removeLocalThreadWorkspace(paths, 'thread-1')).toThrow(
      'Workspace path must be a real directory.'
    )
    expect(existsSync(join(target, 'notes.md'))).toBe(true)
  })

  it('reads ancestor AGENTS.md and CLAUDE.md while excluding the target subdir itself', async () => {
    const base = makeTempDir('cowoo-inherit-')
    const projectRoot = join(base, 'proj')
    mkdirSync(join(projectRoot, 'research', 'video'), { recursive: true })
    writeFileSync(join(projectRoot, 'AGENTS.md'), 'Root agent rules')
    writeFileSync(join(projectRoot, 'CLAUDE.md'), 'Root claude rules')
    writeFileSync(join(projectRoot, 'research', 'AGENTS.md'), 'Research rules')
    writeFileSync(join(projectRoot, 'research', 'video', 'AGENTS.md'), 'Local video rules')

    const inherited = await readInheritedProjectInstructions(projectRoot, 'research/video')
    expect(inherited.map((item) => item.relativePath)).toEqual([
      'AGENTS.md',
      'CLAUDE.md',
      'research/AGENTS.md'
    ])
    expect(inherited[0]?.content).toBe('Root agent rules')
  })

  it('bounds inherited instructions by UTF-8 bytes without splitting characters', async () => {
    const root = makeTempDir('cowoo-instructions-')
    mkdirSync(join(root, 'nested'))
    const content = '\u{1F600}'.repeat(20000)
    writeFileSync(join(root, 'AGENTS.md'), content)
    writeFileSync(join(root, 'CLAUDE.md'), content)
    writeFileSync(join(root, 'nested', 'AGENTS.md'), 'Extra rules')
    const items = await readInheritedProjectInstructions(root, 'nested/work')
    expect(items).toHaveLength(2)
    for (const item of items) {
      expect(Buffer.byteLength(item.content)).toBeLessThanOrEqual(16 * 1024)
      expect(item.content).toContain('...(truncated)')
      expect(item.content).not.toContain('\uFFFD')
    }
  })

  it('lists project subdirectories while skipping ignored build/hidden folders', async () => {
    const base = makeTempDir('cowoo-subdirs-')
    const projectRoot = join(base, 'proj')
    mkdirSync(join(projectRoot, 'apps', 'desktop'), { recursive: true })
    mkdirSync(join(projectRoot, 'node_modules', 'pkg'), { recursive: true })
    mkdirSync(join(projectRoot, '.git', 'refs'), { recursive: true })
    writeFileSync(join(projectRoot, 'apps', 'desktop', 'index.ts'), 'export {}')

    const outside = makeTempDir('cowoo-outside-')
    mkdirSync(join(outside, '.git'))
    symlinkSync(outside, join(projectRoot, 'external'), 'dir')
    const all = await listProjectSubdirectories(projectRoot)
    expect(all.map((d) => d.subpath)).toEqual(['apps', 'apps/desktop'])
    expect(all[1]?.itemCount).toBe(1)

    const filtered = await listProjectSubdirectories(projectRoot, 'desk')
    expect(filtered.map((d) => d.subpath)).toEqual(['apps/desktop'])
  })

  it('scopes monorepo Git status to the thread local subdirectory', async () => {
    const base = makeTempDir('cowoo-mono-diff-')
    const paths = resolveCowooPaths(join(base, 'cowoo-home'))
    const repoRoot = join(base, 'mono')
    mkdirSync(join(repoRoot, 'apps', 'desktop'), { recursive: true })
    mkdirSync(join(repoRoot, 'packages', 'daemon'), { recursive: true })
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoRoot, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'test@cowoo.local'], {
      cwd: repoRoot,
      stdio: 'ignore'
    })
    execFileSync('git', ['config', 'user.name', 'Cowoo Test'], { cwd: repoRoot, stdio: 'ignore' })
    writeFileSync(join(repoRoot, 'apps', 'desktop', 'a.ts'), 'export const a = 1\n')
    writeFileSync(join(repoRoot, 'packages', 'daemon', 'b.ts'), 'export const b = 1\n')
    execFileSync('git', ['add', '.'], { cwd: repoRoot, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoRoot, stdio: 'ignore' })

    writeFileSync(join(repoRoot, 'apps', 'desktop', 'a.ts'), 'export const a = 2\n')
    writeFileSync(join(repoRoot, 'packages', 'daemon', 'b.ts'), 'export const b = 2\n')

    const project: Project = {
      id: 'p1',
      name: 'mono',
      repos: [{ name: 'mono', path: repoRoot, isGit: true }],
      defaultWorkspaceMode: 'local',
      createdAt: 1,
      updatedAt: 1
    }
    const thread: Thread = {
      id: 't1',
      projectId: 'p1',
      title: 'Desktop work',
      pinned: false,
      workspaceMode: 'local',
      localWorkspaceSubpath: 'apps/desktop',
      worktrees: [],
      status: 'idle',
      createdAt: 1,
      updatedAt: 1
    }

    const ws = await fileWorkspace(paths, project, thread)
    expect(ws.root).toBe(threadWorkspaceDir(paths, 't1'))
    expect(ws.mounts).toEqual([{ name: 'desktop', path: join(repoRoot, 'apps/desktop') }])

    const status = await collectThreadGitStatus(project, thread)
    expect(status.totalFiles).toBe(1)
    expect(status.repos[0]?.unstaged.map((f) => f.path)).toEqual(['apps/desktop/a.ts'])

    const external = makeTempDir('cowoo-redirect-')
    mkdirSync(join(external, '.git'))
    rmSync(join(repoRoot, 'apps', 'desktop'), { recursive: true })
    symlinkSync(external, join(repoRoot, 'apps', 'desktop'), 'dir')
    await expect(fileWorkspace(paths, project, thread)).rejects.toThrow('project subdirectory')
    expect((await collectThreadGitStatus(project, thread)).repos).toEqual([])
  })

  it('plans and materializes local thread workspaces asynchronously without pre-creating directories', async () => {
    const base = makeTempDir('cowoo-local-async-')
    const projectRoot = join(base, 'proj')
    mkdirSync(projectRoot, { recursive: true })
    const paths = resolveCowooPaths(join(base, '.cowoo'))
    const planned = await planThreadCreateLocalSubpathAsync(
      { defaultWorkspaceMode: 'local', repos: [{ path: projectRoot }] },
      { localWorkspace: { mode: 'create', path: 'research/async-note' } }
    )
    expect(planned.subpath).toBe('research/async-note')
    expect(planned.createDir).toBeDefined()
    expect(existsSync(planned.createDir!)).toBe(false)

    const wsRoot = await ensureLocalThreadWorkspaceAsync(
      paths,
      'thread-async',
      planned.createDir!,
      'async-note',
      true
    )
    expect(existsSync(planned.createDir!)).toBe(true)
    expect(existsSync(join(wsRoot, 'async-note'))).toBe(true)

    const outside = makeTempDir('cowoo-escape-target-')
    const escapedLink = join(projectRoot, 'escape-now')
    symlinkSync(outside, escapedLink, 'dir')
    await expect(
      ensureLocalThreadWorkspaceAsync(
        paths,
        'thread-escape',
        escapedLink,
        'escape',
        false,
        projectRoot
      )
    ).rejects.toThrow(/escapes/i)

    const nestedEscapeDir = join(escapedLink, 'nested-new-dir')
    await expect(
      ensureLocalThreadWorkspaceAsync(
        paths,
        'thread-escape-mkdir',
        nestedEscapeDir,
        'nested-new-dir',
        true,
        projectRoot
      )
    ).rejects.toThrow(/escapes/i)
    expect(existsSync(join(outside, 'nested-new-dir'))).toBe(false)

    const sharedDir = join(paths.rootDir, 'threads', 'concurrent', 'workspace')
    await expect(
      Promise.all([
        checkWorkspaceDirectoryAsync(paths.rootDir, sharedDir, true),
        checkWorkspaceDirectoryAsync(paths.rootDir, sharedDir, true)
      ])
    ).resolves.toEqual([true, true])
  })
})
