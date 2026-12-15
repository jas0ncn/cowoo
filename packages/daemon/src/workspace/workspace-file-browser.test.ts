import { THREAD_WORKSPACE_TREE_PREFIX as rootNode } from '@cowoo/shared'
import { mkdtemp, mkdir, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import {
  listWorkspaceDirectory,
  previewFile,
  readPreviewImage,
  resolveWorkspaceFileTargetPath,
  saveFile
} from './workspace-file-browser.js'

it('browses linked directories by their workspace aliases and confines writes to mounted targets', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'cowoo-file-test-'))
  try {
    const root = join(temp, 'workspace'),
      repo = join(temp, 'repo'),
      outside = join(temp, 'outside')
    await Promise.all([mkdir(root), mkdir(repo), mkdir(outside)])
    await symlink(repo, join(root, 'repo'), 'dir')
    await symlink(outside, join(repo, 'external'), 'dir')
    await writeFile(join(repo, 'readme.md'), '# Project')
    await writeFile(join(outside, 'notes.md'), 'Notes')
    const workspace = { root, mounts: [{ name: 'repo', path: repo }] }
    expect((await listWorkspaceDirectory(workspace, 'repo')).map((e) => e.name)).toEqual([
      'readme.md'
    ])
    for (const path of ['repo/../outside', outside])
      await expect(listWorkspaceDirectory(workspace, path)).rejects.toThrow()
    for (const path of [
      'readme.md',
      'repo/readme.md',
      './repo/readme.md',
      join(repo, 'readme.md')
    ]) {
      expect(await previewFile(workspace, path)).toMatchObject({
        workspacePath: 'repo/readme.md',
        content: '# Project'
      })
    }
    await symlink(repo, join(outside, 'back'), 'dir')
    await expect(listWorkspaceDirectory(workspace, 'repo/external')).rejects.toThrow('outside')
    const alias = join(root, 'repo', 'external', 'notes.md')
    await expect(previewFile(workspace, 'repo/external/notes.md')).rejects.toThrow('outside')
    await expect(
      saveFile(workspace, alias, { revision: 'any', content: 'Blocked' })
    ).rejects.toThrow('File outside workspace')
    const original = await previewFile(workspace, 'readme.md')
    if (!('revision' in original)) throw new Error('Expected text preview')
    const saved = await saveFile(workspace, original.path, {
      revision: original.revision,
      content: 'Edited'
    })
    await expect(previewFile(workspace, original.path)).resolves.toMatchObject({
      ...saved,
      content: 'Edited'
    })
    await expect(
      saveFile(workspace, original.path, { revision: original.revision, content: 'Lost update' })
    ).rejects.toThrow('changed on disk')
    expect(await previewFile(workspace, join(outside, 'notes.md'))).toMatchObject({
      path: await realpath(join(outside, 'notes.md')),
      workspacePath: null,
      content: 'Notes'
    })
    await expect(
      saveFile(workspace, join(outside, 'notes.md'), { content: 'Blocked', revision: 'any' })
    ).rejects.toThrow('File outside workspace')
    const second = { name: 'second', path: outside }
    await symlink(outside, join(root, second.name), 'dir')
    const multi = { root, mounts: [...workspace.mounts, second] }
    expect((await listWorkspaceDirectory(multi, '')).map((entry) => entry.path)).toEqual([
      'repo',
      'second'
    ])
    expect(await previewFile(multi, './second/notes.md')).toMatchObject({
      workspacePath: 'second/notes.md'
    })
    await expect(previewFile(multi, 'notes.md')).rejects.toThrow()
    await writeFile(join(repo, 'binary'), Buffer.from([1, 0, 2]))
    await expect(previewFile(workspace, 'binary')).resolves.toMatchObject({ kind: 'unsupported' })
    await expect(readPreviewImage(workspace, 'binary')).rejects.toThrow('Unsupported image')
    await expect(previewFile(workspace, repo)).resolves.toMatchObject({ kind: 'unsupported' })
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

it('uses configured mounts for files listed under a missing or stale workspace link', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'cowoo-file-mount-'))
  try {
    const root = join(temp, 'workspace-0')
    const repo = join(temp, 'actual-repo')
    const config = join(repo, '.codex', 'config.toml')
    await mkdir(join(repo, '.codex'), { recursive: true })
    await writeFile(config, 'enabled = true')
    await writeFile(
      join(repo, '.codex', 'diagram.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"/>'
    )
    const workspace = { root, mounts: [{ name: 'repo', path: repo }] }
    const entries = await listWorkspaceDirectory(workspace, 'repo/.codex')
    const entry = entries.find((item) => item.name === 'config.toml')!
    const preview = await previewFile(workspace, entry.path)
    expect(preview).toMatchObject({ workspacePath: entry.path, content: 'enabled = true' })
    expect(await readPreviewImage(workspace, join(root, 'repo/.codex/diagram.svg'))).toMatchObject({
      mime: 'image/svg+xml'
    })
    if (!('revision' in preview)) throw new Error('Expected text preview')
    await mkdir(root)
    await symlink(join(temp, 'missing-repo'), join(root, 'repo'), 'dir')
    await saveFile(workspace, preview.path, {
      revision: preview.revision,
      content: 'enabled = false'
    })
    await expect(previewFile(workspace, entry.path)).resolves.toMatchObject({
      content: 'enabled = false'
    })
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

it('resolves localPath and isDirectory accurately across local, subpath, worktree, symlink, and external targets', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'cowoo-file-localpath-'))
  try {
    const localRoot = join(temp, 'workspace-0')
    const mainRepo = join(temp, 'main-repo')
    const subpathDir = join(mainRepo, 'packages', 'daemon')
    const worktreeRoot = join(temp, 'thread-wt-workspace')
    const worktreeRepo = join(temp, 'wt-repo')
    const externalDir = join(temp, 'external')
    const appBundle = join(mainRepo, 'dist', 'mac-arm64', 'Cowoo.app')
    await Promise.all([
      mkdir(localRoot, { recursive: true }),
      mkdir(subpathDir, { recursive: true }),
      mkdir(worktreeRoot, { recursive: true }),
      mkdir(worktreeRepo, { recursive: true }),
      mkdir(externalDir, { recursive: true }),
      mkdir(join(appBundle, 'Contents'), { recursive: true })
    ])
    await symlink(mainRepo, join(localRoot, 'cowoo'), 'dir')
    await symlink(worktreeRepo, join(worktreeRoot, 'cowoo'), 'dir')
    await writeFile(join(subpathDir, 'index.ts'), 'export const ok = true\n')
    await writeFile(join(worktreeRepo, 'index.ts'), 'export const wt = true\n')
    await writeFile(join(externalDir, 'ext.md'), '# External\n')
    await symlink(join(externalDir, 'ext.md'), join(mainRepo, 'link-to-ext.md'))
    await symlink(join(temp, 'missing-target.txt'), join(mainRepo, 'broken-link'))

    const localWorkspace = { root: localRoot, mounts: [{ name: 'cowoo', path: mainRepo }] }
    const localPreview = await previewFile(localWorkspace, './cowoo/packages/daemon/index.ts')
    expect(localPreview).toMatchObject({
      path: join(localRoot, 'cowoo', 'packages', 'daemon', 'index.ts'),
      workspacePath: 'cowoo/packages/daemon/index.ts',
      localPath: join(mainRepo, 'packages', 'daemon', 'index.ts'),
      isDirectory: false
    })

    await expect(previewFile(localWorkspace, 'cowoo/link-to-ext.md')).rejects.toThrow('outside')
    // Bundle directory returns unsupported preview with isDirectory: true.
    const bundlePreview = await previewFile(localWorkspace, './cowoo/dist/mac-arm64/Cowoo.app')
    expect(bundlePreview).toMatchObject({
      kind: 'unsupported',
      workspacePath: 'cowoo/dist/mac-arm64/Cowoo.app',
      localPath: appBundle,
      isDirectory: true
    })

    // Local subpath mount resolves directly into the thread-locked subdirectory.
    const subpathWorkspace = { root: localRoot, mounts: [{ name: 'daemon', path: subpathDir }] }
    expect(await previewFile(subpathWorkspace, 'daemon/index.ts')).toMatchObject({
      workspacePath: 'daemon/index.ts',
      localPath: join(subpathDir, 'index.ts'),
      isDirectory: false
    })

    // Worktree mount resolves strictly to the isolated worktree path, never the main repo.
    const worktreeWorkspace = {
      root: worktreeRoot,
      mounts: [{ name: 'cowoo', path: worktreeRepo }]
    }
    expect(await previewFile(worktreeWorkspace, 'cowoo/index.ts')).toMatchObject({
      workspacePath: 'cowoo/index.ts',
      localPath: join(worktreeRepo, 'index.ts'),
      isDirectory: false
    })

    // External absolute path keeps its local target outside workspace mounts.
    const externalPreview = await previewFile(localWorkspace, join(externalDir, 'ext.md'))
    expect(externalPreview).toMatchObject({
      workspacePath: null,
      localPath: join(externalDir, 'ext.md'),
      isDirectory: false
    })

    // Target resolution expands tilde paths, preserves special characters and broken symlinks, and rejects null bytes.
    await expect(resolveWorkspaceFileTargetPath(localWorkspace, '~')).resolves.toBe(homedir())
    await expect(
      resolveWorkspaceFileTargetPath(localWorkspace, '~/Downloads/a #1 (2) %3.pdf')
    ).resolves.toBe(join(homedir(), 'Downloads', 'a #1 (2) %3.pdf'))
    await expect(
      resolveWorkspaceFileTargetPath(localWorkspace, '~\\Downloads\\test.txt')
    ).resolves.toBe(join(homedir(), 'Downloads\\test.txt'))
    await expect(resolveWorkspaceFileTargetPath(localWorkspace, 'cowoo/broken-link')).resolves.toBe(
      join(mainRepo, 'broken-link')
    )
    await expect(
      resolveWorkspaceFileTargetPath(localWorkspace, 'cowoo/中文 文件夹 (1) #2 %3/file.txt')
    ).resolves.toBe(join(mainRepo, '中文 文件夹 (1) #2 %3', 'file.txt'))
    await expect(resolveWorkspaceFileTargetPath(localWorkspace, 'cowoo/bad\0path')).rejects.toThrow(
      'Invalid file path'
    )
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

it('edits UTF-8 SVGs and keeps the image endpoint available for SVG files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-svg-preview-'))
  try {
    const path = join(root, 'diagram.SVG')
    const workspace = { root, mounts: [{ name: 'repo', path: root }] }
    const initial = '<svg xmlns="http://www.w3.org/2000/svg"/>'
    await writeFile(path, initial)
    const file = await previewFile(workspace, path)
    expect(file).toMatchObject({
      content: initial,
      revision: expect.stringMatching(/^[a-f0-9]{64}$/)
    })
    if (!('revision' in file)) throw new Error('Expected an editable SVG')
    const content = initial.replace('/>', ' viewBox="0 0 24 24"/>')
    await saveFile(workspace, path, { revision: file.revision, content })
    await expect(previewFile(workspace, path)).resolves.toMatchObject({ content })
    await expect(readPreviewImage(workspace, path)).resolves.toEqual({
      bytes: Buffer.from(content),
      mime: 'image/svg+xml'
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('applies SVG text and image byte limits and rejects invalid text encoding', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-svg-limits-'))
  try {
    const path = join(root, 'diagram.svg')
    const workspace = { root, mounts: [] }
    const mib = 1024 * 1024
    for (const invalid of [Buffer.from([65, 0, 66]), Buffer.from([0xc3, 0x28])]) {
      await writeFile(path, invalid)
      await expect(previewFile(workspace, path)).resolves.toMatchObject({ kind: 'unsupported' })
    }
    await writeFile(path, Buffer.alloc(2 * mib, 32))
    expect(await previewFile(workspace, path)).toHaveProperty('revision')
    for (const bytes of [2 * mib + 1, 16 * mib]) {
      await truncate(path, bytes)
      await expect(previewFile(workspace, path)).resolves.toMatchObject({
        kind: 'image',
        fallbackReason: 'exceeds_text_limit'
      })
    }
    expect((await readPreviewImage(workspace, path)).bytes.length).toBe(16 * mib)
    await truncate(path, 16 * mib + 1)
    await expect(previewFile(workspace, path)).resolves.toMatchObject({ kind: 'unsupported' })
    await expect(readPreviewImage(workspace, path)).rejects.toThrow()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('lists thread files alongside mounts and resolves local paths before falling back to the mount', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cowoo-artifact-tree-'))
  try {
    const root = join(dir, 'workspace')
    const mount = join(dir, 'mount')
    await mkdir(join(root, 'design'), { recursive: true })
    await mkdir(join(mount, 'design'), { recursive: true })
    await symlink(mount, join(root, 'mount'), 'dir')
    await symlink(mount, join(root, 'escaped'), 'dir')
    await writeFile(join(root, 'design', 'report.md'), 'Thread report')
    await writeFile(join(mount, 'design', 'report.md'), 'Mounted report')
    await writeFile(join(mount, 'mounted.txt'), 'Mounted file')
    const workspace = { root, mounts: [{ name: 'mount', path: mount }] }
    expect(await listWorkspaceDirectory(workspace, '')).toMatchObject([
      { path: rootNode, rootKind: 'thread_workspace' },
      { path: 'mount', rootKind: 'mount' }
    ])
    expect(await listWorkspaceDirectory(workspace, rootNode)).toMatchObject([{ name: 'design' }])
    expect(await listWorkspaceDirectory({ root, mounts: [] }, '')).toMatchObject([
      { path: rootNode }
    ])
    await expect(listWorkspaceDirectory(workspace, rootNode + '/escaped')).rejects.toThrow(
      'outside'
    )
    await expect(previewFile(workspace, rootNode + '/escaped/mounted.txt')).rejects.toThrow(
      'outside'
    )
    await expect(
      saveFile(workspace, rootNode + '/escaped/mounted.txt', { revision: 'any', content: '' })
    ).rejects.toThrow('outside')
    await expect(previewFile(workspace, './design/report.md')).resolves.toMatchObject({
      content: 'Thread report',
      workspacePath: rootNode + '/design/report.md'
    })
    await expect(previewFile(workspace, './mounted.txt')).resolves.toMatchObject({
      content: 'Mounted file',
      workspacePath: 'mount/mounted.txt'
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
