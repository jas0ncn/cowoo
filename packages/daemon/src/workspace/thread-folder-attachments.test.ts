import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { MessageFolderAttachment } from '@cowoo/shared'
import {
  inspectFolderForPrompt,
  validateAndNormalizeFolderAttachments
} from './thread-folder-attachments.js'

const tempDirs: string[] = []

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await chmod(dir, 0o755).catch(() => undefined)
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('thread-folder-attachments', () => {
  it('validates real, empty, and symlinked directories and normalizes metadata', async () => {
    const root = await makeTempDir('cowoo-folder-val-')
    const realDir = join(root, 'crash-logs')
    const emptyDir = join(root, 'empty')
    const linkDir = join(root, 'logs-link')
    await mkdir(realDir)
    await mkdir(emptyDir)
    await writeFile(join(realDir, 'app.log'), 'error')
    await writeFile(join(realDir, '.DS_Store'), 'noise')
    await symlink(realDir, linkDir)

    const input: MessageFolderAttachment[] = [
      { id: 'f1', kind: 'folder', name: 'spoofed', path: `${realDir}/`, sourceHint: 'Downloads' },
      { id: 'f2', kind: 'folder', name: 'empty', path: emptyDir },
      { id: 'f3', kind: 'folder', name: 'logs-link', path: linkDir }
    ]

    const validated = await validateAndNormalizeFolderAttachments(input)
    expect(validated).toHaveLength(3)
    expect(validated?.[0]).toMatchObject({
      id: 'f1',
      kind: 'folder',
      name: 'crash-logs',
      path: realDir,
      entryCount: 1,
      entryCountTruncated: false,
      sourceHint: 'Downloads'
    })
    expect(validated?.[1]).toMatchObject({
      kind: 'folder',
      name: 'empty',
      entryCount: 0,
      entryCountTruncated: false
    })
    expect(validated?.[2]).toMatchObject({
      kind: 'folder',
      name: 'logs-link',
      isSymlink: true
    })
    if (validated?.[2]?.kind === 'folder') {
      expect(validated[2].resolvedPath).toBeTruthy()
    }
  })

  it('rejects missing paths, non-directories, and unreadable directories', async () => {
    const root = await makeTempDir('cowoo-folder-err-')
    const regularFile = join(root, 'note.txt')
    await writeFile(regularFile, 'hi')

    await expect(
      validateAndNormalizeFolderAttachments([
        { id: 'f1', kind: 'folder', name: 'missing', path: join(root, 'nope') }
      ])
    ).rejects.toThrow('no longer available on disk')

    await expect(
      validateAndNormalizeFolderAttachments([
        { id: 'f2', kind: 'folder', name: 'note.txt', path: regularFile }
      ])
    ).rejects.toThrow('is not a directory')

    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      const locked = join(root, 'locked')
      await mkdir(locked)
      await chmod(locked, 0o000)
      tempDirs.push(locked)
      await expect(
        validateAndNormalizeFolderAttachments([
          { id: 'f3', kind: 'folder', name: 'locked', path: locked }
        ])
      ).rejects.toThrow('is not readable on disk')
      await chmod(locked, 0o755)
    }
  })

  it('inspects folder for prompt with deterministic dirs-first sorting and noise filtering', async () => {
    const root = await makeTempDir('cowoo-folder-prompt-')
    await writeFile(join(root, 'zeta.txt'), 'z')
    await writeFile(join(root, 'alpha.txt'), 'a')
    await writeFile(join(root, '.DS_Store'), 'noise')
    await mkdir(join(root, 'src'))
    await mkdir(join(root, 'docs'))

    const info = await inspectFolderForPrompt(root)
    expect(info.ok).toBe(true)
    if (info.ok) {
      expect(info.entryCount).toBe(4)
      expect(info.entryCountTruncated).toBe(false)
      expect(info.sampleEntries).toEqual(['docs/', 'src/', 'alpha.txt', 'zeta.txt'])
    }
  })
})
