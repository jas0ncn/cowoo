import type { AppUpdater, UpdateInfo } from 'electron-updater'
import { expect, it, vi } from 'vitest'
import {
  CowooUpdateProvider,
  configureUpdateFeed,
  updateFeedFilename
} from './update-feed-provider.js'

const manifest = `version: 0.16.4
files:
  - url: Cowoo-0.16.4-macOS-arm64.zip
    sha512: arm64-checksum
    size: 10
  - url: Cowoo-0.16.4-macOS-x64.zip
    sha512: x64-checksum
    size: 11
path: Cowoo-0.16.4-macOS-x64.zip
sha512: x64-checksum
releaseDate: '2026-12-17T00:00:00.000Z'
`

class TestProvider extends CowooUpdateProvider {
  requestedUrl: URL | null = null

  protected override async httpRequest(url: URL): Promise<string | null> {
    this.requestedUrl = url
    return manifest
  }
}

function createProvider(platform: 'darwin' | 'win32') {
  return new TestProvider(
    { url: 'https://download.cowoo.dev/mac' },
    {} as AppUpdater,
    { platform, executor: null, isUseMultipleRangeRequest: true } as never
  )
}

it('uses platform-specific update feed filenames', () => {
  expect(updateFeedFilename('darwin')).toBe('latest-macOS.yml')
  expect(updateFeedFilename('win32')).toBe('latest-Windows.yml')
  expect(updateFeedFilename('linux')).toBeNull()
})

it('fetches the platform manifest and resolves relative asset URLs', async () => {
  const provider = createProvider('darwin')
  const info: UpdateInfo = await provider.getLatestVersion()

  expect(provider.requestedUrl?.pathname).toBe('/mac/latest-macOS.yml')
  expect(info.version).toBe('0.16.4')
  expect(provider.resolveFiles(info).map((file) => file.url.href)).toEqual([
    'https://download.cowoo.dev/mac/Cowoo-0.16.4-macOS-arm64.zip',
    'https://download.cowoo.dev/mac/Cowoo-0.16.4-macOS-x64.zip'
  ])
})

it('rejects update files without checksums', () => {
  const provider = createProvider('win32')
  expect(() =>
    provider.resolveFiles({
      version: '0.16.4',
      files: [{ url: 'Cowoo-0.16.4-Windows-x64.exe' }],
      path: '',
      sha512: '',
      releaseDate: ''
    } as UpdateInfo)
  ).toThrow('has no checksum')
})

it('configures the custom R2 feed provider for supported platforms', () => {
  const setFeedURL = vi.fn()
  const updater = { setFeedURL } as unknown as AppUpdater

  expect(configureUpdateFeed(updater, 'linux')).toBe(false)
  expect(setFeedURL).not.toHaveBeenCalled()

  expect(configureUpdateFeed(updater, 'win32')).toBe(true)
  expect(setFeedURL).toHaveBeenCalledWith(
    expect.objectContaining({
      provider: 'custom',
      url: 'https://download.cowoo.dev/windows',
      updateProvider: CowooUpdateProvider
    })
  )
})
