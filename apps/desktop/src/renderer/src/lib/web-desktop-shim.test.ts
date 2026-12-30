import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canAttachLocalFolders } from '../components/thread/composer-folder-ingest'
import {
  NativeFolderPickerUnavailableError,
  installWebDesktopShimIfNeeded
} from './web-desktop-shim'

describe('Web Mode desktop shim', () => {
  const addClass = vi.fn()
  const open = vi.fn()

  beforeEach(() => {
    vi.stubEnv('DEV', true)
    vi.stubEnv('VITE_COWOO_WEB_MODE', '1')
    vi.stubGlobal('window', { open })
    vi.stubGlobal('navigator', { platform: 'MacIntel', language: 'zh-HK' })
    vi.stubGlobal('document', { documentElement: { classList: { add: addClass } } })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.clearAllMocks()
  })

  it('distinguishes cancellation from unsupported pickers without enabling attachments', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ supported: true, paths: ['/repo'] }))
        .mockResolvedValueOnce(Response.json({ supported: true, paths: [] }))
        .mockResolvedValueOnce(Response.json({ supported: false }, { status: 501 }))
    )
    installWebDesktopShimIfNeeded()
    expect(window.cowooDesktop?.isWebMode).toBe(true)
    expect(canAttachLocalFolders()).toBe(false)
    const pick = window.cowooDesktop!.pickFolders!
    expect(await pick()).toEqual(['/repo'])
    expect(await pick()).toEqual([])
    await expect(pick()).rejects.toBeInstanceOf(NativeFolderPickerUnavailableError)
  })
  it('preserves the existing Electron bridge', () => {
    const desktop = { platform: 'darwin' }
    vi.stubGlobal('window', { cowooDesktop: desktop })
    installWebDesktopShimIfNeeded()
    expect(window.cowooDesktop).toBe(desktop)
    expect(addClass).not.toHaveBeenCalled()
  })

  it('requires both a dev build and opt-in', () => {
    vi.stubEnv('DEV', false)
    installWebDesktopShimIfNeeded()
    expect(window.cowooDesktop).toBeUndefined()

    vi.stubEnv('DEV', true)
    vi.stubEnv('VITE_COWOO_WEB_MODE', '')
    installWebDesktopShimIfNeeded()
    expect(window.cowooDesktop).toBeUndefined()
  })

  it('loads daemon credentials without caching and omits native capabilities', async () => {
    const runtime = {
      pid: 1,
      host: '127.0.0.1',
      port: 8080,
      token: 'placeholder-token',
      startedAt: 1,
      appVersion: '1.0.0'
    }
    const fetchMock = vi.fn(async () => Response.json(runtime))
    vi.stubGlobal('fetch', fetchMock)
    installWebDesktopShimIfNeeded()
    const desktop = window.cowooDesktop!
    expect(addClass).toHaveBeenCalledWith('mac-full-screen')
    expect(desktop.platform).toBe('darwin')
    expect(await desktop.setLanguage('system')).toBe('zh-TW')
    expect(await desktop.getDaemonConnection()).toEqual(runtime)
    expect(fetchMock).toHaveBeenCalledWith('/__cowoo/daemon', { cache: 'no-store' })
    expect(desktop.getDaemonWebSocketUrl?.()).toBe('/__cowoo/ws')
    for (const capability of [
      'exportDaemonLog',
      'revealInFileManager',
      'openInFileManager',
      'openHtmlInBrowser',
      'getStayAwake',
      'setStayAwake',
      'browser'
    ]) {
      expect(desktop).not.toHaveProperty(capability)
    }
  })

  it('only opens absolute HTTP and HTTPS URLs', async () => {
    installWebDesktopShimIfNeeded()
    const desktop = window.cowooDesktop!
    for (const url of ['file:///tmp/test', 'javascript:void(0)', 'data:text/plain,test', '/page']) {
      await desktop.openExternalUrl(url)
    }
    expect(open).not.toHaveBeenCalled()
    await desktop.openExternalUrl('https://example.com/')
    expect(open).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer')
  })
})
