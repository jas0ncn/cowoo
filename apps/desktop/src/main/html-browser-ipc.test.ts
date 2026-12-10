import { EventEmitter } from 'node:events'
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { BrowserWindow } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openLocalHtmlInBrowser, registerHtmlBrowserIpc } from './html-browser-ipc.js'

const { handle, openExternal, getApplicationInfoForProtocol, execFileMock, spawnMock } = vi.hoisted(
  () => ({
    handle: vi.fn(),
    openExternal: vi.fn(),
    getApplicationInfoForProtocol: vi.fn(),
    execFileMock: vi.fn(),
    spawnMock: vi.fn()
  })
)

vi.mock('electron', () => ({
  app: { getApplicationInfoForProtocol },
  ipcMain: { handle },
  shell: { openExternal }
}))

vi.mock('node:child_process', () => ({
  execFile: execFileMock,
  spawn: spawnMock
}))

function mockExecFileSuccess(stdout = '') {
  execFileMock.mockImplementationOnce(
    (
      _cmd: string,
      _args: readonly string[],
      _opts: unknown,
      cb: (err: Error | null, res: { stdout: string; stderr: string }) => void
    ) => {
      cb(null, { stdout, stderr: '' })
    }
  )
}

function mockExecFileFailure(message = 'command failed') {
  execFileMock.mockImplementationOnce(
    (
      _cmd: string,
      _args: readonly string[],
      _opts: unknown,
      cb: (err: Error | null, res?: { stdout: string; stderr: string }) => void
    ) => {
      cb(new Error(message))
    }
  )
}

describe('html-browser-ipc', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    openExternal.mockResolvedValue(undefined)
    getApplicationInfoForProtocol.mockRejectedValue(new Error('not mocked'))
  })

  it('rejects non-mainFrame senders with permission_denied', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'cowoo-html-ipc-'))
    try {
      const htmlPath = join(temp, 'report.html')
      await writeFile(htmlPath, '<h1>Hi</h1>')

      const mainFrame = {}
      registerHtmlBrowserIpc(() => ({ webContents: { mainFrame } }) as BrowserWindow)

      const handler = handle.mock.calls.find(
        ([channel]) => channel === 'cowoo:open-html-in-browser'
      )?.[1]
      expect(handler).toBeTypeOf('function')

      await expect(handler({ senderFrame: {} }, { path: htmlPath })).resolves.toEqual({
        ok: false,
        code: 'permission_denied'
      })
      expect(openExternal).not.toHaveBeenCalled()
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })

  it('rejects malformed inputs, relative paths, control chars, URI schemes, and invalid search/hash', async () => {
    for (const input of [
      null,
      {},
      { path: '' },
      { path: 'reports/index.html' },
      { path: '/tmp/bad\0report.html' },
      { path: '/tmp/bad\nreport.html' },
      { path: 'file:///tmp/report.html' },
      { path: 'https://example.com/report.html' },
      { path: 'javascript:alert(1)' },
      { path: '/tmp/report.html', search: 'mode=compact' },
      { path: '/tmp/report.html', search: '?mode=\ncompact' },
      { path: '/tmp/report.html', hash: 'section-1' },
      { path: '/tmp/report.html', hash: '#sec\x07tion' }
    ]) {
      await expect(openLocalHtmlInBrowser(input)).resolves.toEqual({
        ok: false,
        code: 'invalid_path'
      })
    }
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('rejects non-HTML files, directories, macOS bundles, and symlink escapes with not_html_file', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'cowoo-html-sec-'))
    try {
      const scriptFile = join(temp, 'run.sh')
      const commandFile = join(temp, 'launch.command')
      const jsFile = join(temp, 'app.js')
      const mdFile = join(temp, 'readme.md')
      const svgFile = join(temp, 'chart.svg')
      const fakeHtmlDir = join(temp, 'dir.html')
      const appBundle = join(temp, 'Fake.app')
      const symlinkToSh = join(temp, 'escape.html')
      const symlinkToDir = join(temp, 'dir-link.html')
      const symlinkToApp = join(temp, 'app-link.html')

      await Promise.all([
        writeFile(scriptFile, '#!/bin/sh\necho hi'),
        writeFile(commandFile, '#!/bin/sh\necho hi'),
        writeFile(jsFile, 'console.log(1)'),
        writeFile(mdFile, '# md'),
        writeFile(svgFile, '<svg/>'),
        mkdir(fakeHtmlDir),
        mkdir(join(appBundle, 'Contents'), { recursive: true })
      ])
      await Promise.all([
        symlink(scriptFile, symlinkToSh),
        symlink(fakeHtmlDir, symlinkToDir),
        symlink(appBundle, symlinkToApp)
      ])

      for (const candidate of [
        scriptFile,
        commandFile,
        jsFile,
        mdFile,
        svgFile,
        fakeHtmlDir,
        appBundle,
        symlinkToSh,
        symlinkToDir,
        symlinkToApp
      ]) {
        await expect(openLocalHtmlInBrowser({ path: candidate })).resolves.toEqual({
          ok: false,
          code: 'not_html_file'
        })
      }
      expect(openExternal).not.toHaveBeenCalled()
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })

  it('maps missing files, broken symlinks, and unreadable files to not_found and permission_denied', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'cowoo-html-fs-'))
    const lockedHtml = join(temp, 'locked.html')
    try {
      const brokenLink = join(temp, 'broken.html')
      await symlink(join(temp, 'missing.html'), brokenLink)
      await writeFile(lockedHtml, '<h1>Secret</h1>')

      await expect(openLocalHtmlInBrowser({ path: join(temp, 'absent.html') })).resolves.toEqual({
        ok: false,
        code: 'not_found'
      })
      await expect(openLocalHtmlInBrowser({ path: brokenLink })).resolves.toEqual({
        ok: false,
        code: 'not_found'
      })

      if (process.platform !== 'win32' && process.getuid?.() !== 0) {
        await chmod(lockedHtml, 0o000)
        await expect(openLocalHtmlInBrowser({ path: lockedHtml })).resolves.toEqual({
          ok: false,
          code: 'permission_denied'
        })
      }
    } finally {
      await chmod(lockedHtml, 0o644).catch(() => {})
      await rm(temp, { recursive: true, force: true })
    }
  })

  it('encodes special characters via pathToFileURL and preserves query/hash for .html, .HTML, .htm, and safe symlinks', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'cowoo-html-url-'))
    try {
      const specialFile = join(temp, '中文 报告 (v2) #1 %2.HTML')
      const htmFile = join(temp, 'page.htm')
      const aliasLink = join(temp, 'alias.html')
      await writeFile(specialFile, '<h1>Report</h1>')
      await writeFile(htmFile, '<h1>Page</h1>')
      await symlink(htmFile, aliasLink)

      const launchedUrls: string[] = []
      const launchWithBrowser = vi.fn(async (_browser: string, url: string) => {
        launchedUrls.push(url)
        return true
      })

      const canonicalSpecial = await realpath(specialFile)
      const expectedSpecialUrl = pathToFileURL(canonicalSpecial)
      expectedSpecialUrl.search = '?mode=compact&tab=1'
      expectedSpecialUrl.hash = '#/q3'

      await expect(
        openLocalHtmlInBrowser(
          { path: specialFile, search: '?mode=compact&tab=1', hash: '#/q3' },
          {
            platform: 'darwin',
            resolveDefaultBrowser: async () => '/Applications/Google Chrome.app',
            launchWithBrowser
          }
        )
      ).resolves.toEqual({ ok: true })
      expect(launchedUrls[0]).toBe(expectedSpecialUrl.toString())
      expect(launchedUrls[0]).toContain('%231')
      expect(launchedUrls[0]).toContain('%252.HTML')
      expect(launchedUrls[0]).toMatch(/\?mode=compact&tab=1#\/q3$/)

      await expect(
        openLocalHtmlInBrowser(
          { path: aliasLink },
          {
            platform: 'darwin',
            resolveDefaultBrowser: async () => '/Applications/Safari.app',
            launchWithBrowser
          }
        )
      ).resolves.toEqual({ ok: true })
      const canonicalHtm = await realpath(htmFile)
      expect(launchedUrls[1]).toBe(pathToFileURL(canonicalHtm).toString())
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })

  it('launches default browser on macOS via getApplicationInfoForProtocol and JXA fallback', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'cowoo-html-mac-'))
    try {
      const htmlFile = join(temp, 'report.html')
      await writeFile(htmlFile, '<h1>Mac</h1>')
      const expectedUrl = pathToFileURL(await realpath(htmlFile)).toString()

      getApplicationInfoForProtocol.mockResolvedValueOnce({
        path: '/Applications/Google Chrome.app'
      })
      mockExecFileSuccess('')

      await expect(
        openLocalHtmlInBrowser({ path: htmlFile }, { platform: 'darwin' })
      ).resolves.toEqual({
        ok: true
      })
      expect(execFileMock).toHaveBeenCalledWith(
        '/usr/bin/open',
        ['-a', '/Applications/Google Chrome.app', expectedUrl],
        { timeout: 5000 },
        expect.any(Function)
      )

      vi.clearAllMocks()
      getApplicationInfoForProtocol.mockRejectedValueOnce(new Error('unsupported'))
      mockExecFileSuccess('/Applications/Arc.app\n')
      mockExecFileSuccess('')

      await expect(
        openLocalHtmlInBrowser({ path: htmlFile }, { platform: 'darwin' })
      ).resolves.toEqual({
        ok: true
      })
      expect(execFileMock).toHaveBeenNthCalledWith(
        1,
        '/usr/bin/osascript',
        expect.arrayContaining(['-l', 'JavaScript']),
        { timeout: 3000 },
        expect.any(Function)
      )
      expect(execFileMock).toHaveBeenNthCalledWith(
        2,
        '/usr/bin/open',
        ['-a', '/Applications/Arc.app', expectedUrl],
        { timeout: 5000 },
        expect.any(Function)
      )
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })

  it('launches default browser on Windows via detached spawn without shell: true', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'cowoo-html-win-'))
    try {
      const htmlFile = join(temp, 'report.html')
      const fakeBrowserExe = join(temp, 'chrome.exe')
      await writeFile(htmlFile, '<h1>Win</h1>')
      await writeFile(fakeBrowserExe, '')
      const expectedUrl = pathToFileURL(await realpath(htmlFile)).toString()

      getApplicationInfoForProtocol.mockResolvedValueOnce({ path: fakeBrowserExe })
      const unref = vi.fn()
      spawnMock.mockImplementationOnce(() => {
        const child = Object.assign(new EventEmitter(), { unref })
        queueMicrotask(() => child.emit('spawn'))
        return child
      })

      await expect(
        openLocalHtmlInBrowser({ path: htmlFile }, { platform: 'win32' })
      ).resolves.toEqual({
        ok: true
      })
      expect(spawnMock).toHaveBeenCalledWith(fakeBrowserExe, [expectedUrl], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      })
      expect(unref).toHaveBeenCalledTimes(1)
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })

  it('launches default browser on Linux via xdg-settings + gtk-launch and falls back to openExternal', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'cowoo-html-linux-'))
    try {
      const htmlFile = join(temp, 'report.html')
      await writeFile(htmlFile, '<h1>Linux</h1>')
      const expectedUrl = pathToFileURL(await realpath(htmlFile)).toString()

      mockExecFileSuccess('google-chrome.desktop\n')
      mockExecFileSuccess('')

      await expect(
        openLocalHtmlInBrowser({ path: htmlFile }, { platform: 'linux' })
      ).resolves.toEqual({
        ok: true
      })
      expect(execFileMock).toHaveBeenNthCalledWith(
        1,
        'xdg-settings',
        ['get', 'default-web-browser'],
        { timeout: 3000 },
        expect.any(Function)
      )
      expect(execFileMock).toHaveBeenNthCalledWith(
        2,
        'gtk-launch',
        ['google-chrome.desktop', expectedUrl],
        { timeout: 5000 },
        expect.any(Function)
      )

      vi.clearAllMocks()
      mockExecFileFailure('xdg-settings missing')
      openExternal.mockResolvedValueOnce(undefined)

      await expect(
        openLocalHtmlInBrowser({ path: htmlFile }, { platform: 'linux' })
      ).resolves.toEqual({
        ok: true
      })
      expect(openExternal).toHaveBeenCalledWith(expectedUrl)

      vi.clearAllMocks()
      mockExecFileFailure('xdg-settings missing')
      openExternal.mockRejectedValueOnce(new Error('launch failed'))

      await expect(
        openLocalHtmlInBrowser({ path: htmlFile }, { platform: 'linux' })
      ).resolves.toEqual({
        ok: false,
        code: 'open_failed'
      })
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })
})
