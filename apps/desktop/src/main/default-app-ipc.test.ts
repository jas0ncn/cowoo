import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'
import { registerDefaultAppIpc } from './default-app-ipc.js'

const { handle, openPath } = vi.hoisted(() => ({ handle: vi.fn(), openPath: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle }, shell: { openPath } }))

it('only opens daemon-approved regular documents or media for the main frame', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'cowoo-default-app-'))
  const root = await realpath(temporary)
  const mainFrame = {}
  const connect = vi.fn().mockResolvedValue({ host: '127.0.0.1', port: 3001, token: 'test-key' })
  const fetchStub = vi.fn()
  vi.stubGlobal('fetch', fetchStub)
  try {
    registerDefaultAppIpc(() => ({ webContents: { mainFrame } }) as BrowserWindow, connect)
    expect(handle.mock.calls[0]?.[0]).toBe('cowoo:open-file-in-default-app')
    const open = handle.mock.calls[0]?.[1]
    const file = join(root, 'movie.mp4')
    await writeFile(file, 'video')
    await expect(open({ senderFrame: {} }, { projectId: 'p', path: file })).resolves.toMatchObject({
      code: 'permission_denied'
    })
    for (const name of ['script.sh', 'program.exe', 'malicious.app', 'page.html']) {
      await expect(
        open({ senderFrame: mainFrame }, { projectId: 'p', path: join(root, name) })
      ).resolves.toMatchObject({ code: 'unsupported_file_type' })
    }
    await expect(
      open({ senderFrame: mainFrame }, { projectId: 'p', path: 'file:///sample.pdf' })
    ).resolves.toMatchObject({ code: 'invalid_path' })
    expect(connect).not.toHaveBeenCalled()
    for (const name of ['movie.mp4', 'report.pdf', 'proposal.docx']) {
      const path = join(root, name)
      await writeFile(path, 'test file')
      fetchStub.mockResolvedValueOnce(Response.json({ localPath: path }))
      openPath.mockResolvedValueOnce('')
      await expect(open({ senderFrame: mainFrame }, { projectId: 'p', path })).resolves.toEqual({
        ok: true
      })
      expect(openPath).toHaveBeenLastCalledWith(path)
    }
    const directory = join(root, 'folder.pdf')
    await mkdir(directory)
    fetchStub.mockResolvedValueOnce(Response.json({ localPath: directory }))
    await expect(
      open({ senderFrame: mainFrame }, { projectId: 'p', path: directory })
    ).resolves.toMatchObject({ ok: false })
    const symlinkPath = join(root, 'redirect.pdf')
    await symlink(join(root, 'report.pdf'), symlinkPath)
    fetchStub.mockResolvedValueOnce(Response.json({ localPath: symlinkPath }))
    await expect(
      open({ senderFrame: mainFrame }, { projectId: 'p', path: symlinkPath })
    ).resolves.toMatchObject({ ok: false })
    fetchStub.mockResolvedValueOnce(new Response(null, { status: 403 }))
    await expect(
      open({ senderFrame: mainFrame }, { projectId: 'p', path: file })
    ).resolves.toMatchObject({ code: 'permission_denied' })

    // Attachment union arm: happy path, non-mainFrame rejection, bundle/symlink rejection.
    const attachmentPdf = join(root, 'attach-123.pdf')
    await writeFile(attachmentPdf, '%PDF-1.4')
    await expect(
      open({ senderFrame: {} }, { threadId: 't1', attachmentId: 'attach-123.pdf' })
    ).resolves.toMatchObject({ code: 'permission_denied' })

    fetchStub.mockResolvedValueOnce(
      Response.json({ id: 'attach-123.pdf', path: attachmentPdf, size: 8 })
    )
    openPath.mockResolvedValueOnce('')
    await expect(
      open({ senderFrame: mainFrame }, { threadId: 't1', attachmentId: 'attach-123.pdf' })
    ).resolves.toEqual({ ok: true })
    expect(openPath).toHaveBeenLastCalledWith(attachmentPdf)

    const bundleDir = join(root, 'Evil.app')
    await mkdir(bundleDir)
    const bundlePdf = join(bundleDir, 'doc.pdf')
    await writeFile(bundlePdf, '%PDF-1.4')
    fetchStub.mockResolvedValueOnce(Response.json({ id: 'evil.pdf', path: bundlePdf, size: 8 }))
    await expect(
      open({ senderFrame: mainFrame }, { threadId: 't1', attachmentId: 'evil.pdf' })
    ).resolves.toMatchObject({ code: 'unsupported_file_type' })

    fetchStub.mockResolvedValueOnce(Response.json({ id: 'link.pdf', path: symlinkPath, size: 8 }))
    await expect(
      open({ senderFrame: mainFrame }, { threadId: 't1', attachmentId: 'link.pdf' })
    ).resolves.toMatchObject({ code: 'invalid_path' })

    expect(openPath).toHaveBeenCalledTimes(4)
  } finally {
    vi.unstubAllGlobals()
    await rm(temporary, { recursive: true, force: true })
  }
})
