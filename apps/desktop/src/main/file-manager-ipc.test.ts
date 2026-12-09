import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openInFileManager, registerFileManagerIpc } from './file-manager-ipc.js'

const { handle, showItemInFolder, openPath } = vi.hoisted(() => ({
  handle: vi.fn(),
  showItemInFolder: vi.fn(),
  openPath: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: { handle },
  shell: { showItemInFolder, openPath }
}))

describe('file-manager-ipc', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    openPath.mockResolvedValue('')
  })

  it('rejects non-mainFrame senders and keeps legacy revealInFileManager returning boolean', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'cowoo-fm-ipc-'))
    try {
      const filePath = join(temp, 'hello.txt')
      await writeFile(filePath, 'hello')

      const mainFrame = {}
      registerFileManagerIpc(() => ({ webContents: { mainFrame } }) as BrowserWindow)

      const openHandler = handle.mock.calls.find(
        ([channel]) => channel === 'cowoo:open-in-file-manager'
      )?.[1]
      const legacyHandler = handle.mock.calls.find(
        ([channel]) => channel === 'cowoo:reveal-in-file-manager'
      )?.[1]

      expect(openHandler).toBeTypeOf('function')
      expect(legacyHandler).toBeTypeOf('function')

      await expect(
        openHandler({ senderFrame: {} }, { path: filePath, mode: 'reveal' })
      ).resolves.toEqual({ ok: false, code: 'permission_denied' })
      await expect(legacyHandler({ senderFrame: {} }, filePath)).resolves.toBe(false)

      await expect(
        openHandler({ senderFrame: mainFrame }, { path: filePath, mode: 'reveal' })
      ).resolves.toEqual({ ok: true, effectiveMode: 'reveal' })
      await expect(legacyHandler({ senderFrame: mainFrame }, filePath)).resolves.toBe(true)
      await expect(
        legacyHandler({ senderFrame: mainFrame }, join(temp, 'missing.txt'))
      ).resolves.toBe(false)
      expect(showItemInFolder).toHaveBeenCalledWith(filePath)
      expect(openPath).not.toHaveBeenCalled()
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })

  it('rejects malformed, null-byte, URI scheme, and relative paths with invalid_path', async () => {
    for (const input of [
      null,
      { path: '', mode: 'reveal' },
      { path: 'relative/path.txt', mode: 'reveal' },
      { path: '/tmp/bad\0file.txt', mode: 'reveal' },
      { path: 'file:///etc/passwd', mode: 'reveal' },
      { path: 'https://example.com/a', mode: 'open_dir' },
      { path: '/tmp/file.txt', mode: 'execute' }
    ]) {
      await expect(openInFileManager(input, 'darwin')).resolves.toEqual({
        ok: false,
        code: 'invalid_path'
      })
    }
    expect(showItemInFolder).not.toHaveBeenCalled()
    expect(openPath).not.toHaveBeenCalled()
  })

  it('reveals regular files and broken symlinks while failing open_dir on broken symlinks and files', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'cowoo-fm-reveal-'))
    try {
      const specialFile = join(temp, '中文 文件 (1) #2 %3.txt')
      await writeFile(specialFile, 'content')
      const brokenLink = join(temp, 'broken-link')
      await symlink(join(temp, 'does-not-exist'), brokenLink)

      await expect(
        openInFileManager({ path: specialFile, mode: 'reveal' }, 'darwin')
      ).resolves.toEqual({ ok: true, effectiveMode: 'reveal' })
      expect(showItemInFolder).toHaveBeenLastCalledWith(specialFile)
      expect(openPath).not.toHaveBeenCalled()

      await expect(
        openInFileManager({ path: brokenLink, mode: 'reveal' }, 'darwin')
      ).resolves.toEqual({ ok: true, effectiveMode: 'reveal' })
      expect(showItemInFolder).toHaveBeenLastCalledWith(brokenLink)

      await expect(
        openInFileManager({ path: brokenLink, mode: 'open_dir' }, 'darwin')
      ).resolves.toEqual({ ok: false, code: 'not_found' })

      await expect(
        openInFileManager({ path: specialFile, mode: 'open_dir' }, 'darwin')
      ).resolves.toEqual({ ok: false, code: 'not_a_directory' })
      expect(openPath).not.toHaveBeenCalled()
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })

  it('forces macOS bundles, disguised Info.plist dirs, and symlinks to .app to downgrade to reveal', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'cowoo-fm-bundle-'))
    try {
      const appBundle = join(temp, 'Cowoo.app')
      await mkdir(join(appBundle, 'Contents'), { recursive: true })

      const disguisedBundle = join(temp, 'DisguisedBundleDir')
      await mkdir(join(disguisedBundle, 'Contents'), { recursive: true })
      await writeFile(join(disguisedBundle, 'Contents', 'Info.plist'), '<plist/>')

      const symlinkToApp = join(temp, 'plain-alias')
      await symlink(appBundle, symlinkToApp, 'dir')

      for (const candidate of [`${appBundle}/`, disguisedBundle, symlinkToApp]) {
        await expect(
          openInFileManager({ path: candidate, mode: 'open_dir' }, 'darwin')
        ).resolves.toEqual({ ok: true, effectiveMode: 'reveal' })
      }

      expect(openPath).not.toHaveBeenCalled()
      expect(showItemInFolder).toHaveBeenNthCalledWith(1, appBundle)
      expect(showItemInFolder).toHaveBeenNthCalledWith(2, disguisedBundle)
      expect(showItemInFolder).toHaveBeenNthCalledWith(3, symlinkToApp)
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })

  it('opens ordinary directories via shell.openPath and surfaces open_failed, not_found, and permission_denied', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'cowoo-fm-dir-'))
    const lockedDir = join(temp, 'locked')
    try {
      const normalDir = join(temp, '中文 目录 (1) #2 %3')
      await mkdir(normalDir)
      await mkdir(lockedDir)

      await expect(
        openInFileManager({ path: `${normalDir}/`, mode: 'open_dir' }, 'darwin')
      ).resolves.toEqual({ ok: true, effectiveMode: 'open_dir' })
      expect(openPath).toHaveBeenLastCalledWith(normalDir)

      openPath.mockResolvedValueOnce('Failed to open directory')
      await expect(
        openInFileManager({ path: normalDir, mode: 'open_dir' }, 'darwin')
      ).resolves.toEqual({ ok: false, code: 'open_failed' })

      await expect(
        openInFileManager({ path: join(temp, 'missing'), mode: 'reveal' }, 'darwin')
      ).resolves.toEqual({ ok: false, code: 'not_found' })

      if (process.platform !== 'win32' && process.getuid?.() !== 0) {
        await chmod(lockedDir, 0o000)
        await expect(
          openInFileManager({ path: lockedDir, mode: 'open_dir' }, 'darwin')
        ).resolves.toEqual({ ok: false, code: 'permission_denied' })
      }
    } finally {
      await chmod(lockedDir, 0o755).catch(() => {})
      await rm(temp, { recursive: true, force: true })
    }
  })
})
