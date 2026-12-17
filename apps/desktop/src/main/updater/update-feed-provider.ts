import electronUpdater, {
  type AppUpdater,
  type ResolvedUpdateFileInfo,
  type UpdateInfo
} from 'electron-updater'
import type { ProviderRuntimeOptions } from 'electron-updater/out/providers/Provider'
import { parse } from 'yaml'

const { Provider } = electronUpdater

type UpdateFeedPlatform = 'darwin' | 'win32'

export const UPDATE_FEED_URLS: Record<UpdateFeedPlatform, string> = {
  darwin: 'https://download.cowoo.dev/mac',
  win32: 'https://download.cowoo.dev/windows'
}

export const UPDATE_FEED_FILES: Record<UpdateFeedPlatform, string> = {
  darwin: 'latest-macOS.yml',
  win32: 'latest-Windows.yml'
}

export function updateFeedFilename(platform: NodeJS.Platform): string | null {
  return platform === 'darwin' || platform === 'win32' ? UPDATE_FEED_FILES[platform] : null
}

interface CowooFeedOptions {
  readonly url: string
}

export class CowooUpdateProvider extends Provider<UpdateInfo> {
  private readonly baseUrl: URL
  private readonly filename: string

  constructor(
    options: CowooFeedOptions,
    _updater: AppUpdater,
    runtimeOptions: ProviderRuntimeOptions
  ) {
    super(runtimeOptions)
    this.baseUrl = new URL(options.url.endsWith('/') ? options.url : `${options.url}/`)
    this.filename = updateFeedFilename(runtimeOptions.platform) ?? UPDATE_FEED_FILES.darwin
  }

  async getLatestVersion(): Promise<UpdateInfo> {
    const channelUrl = new URL(this.filename, this.baseUrl)
    channelUrl.search = `noCache=${Date.now().toString(32)}`
    const raw = await this.httpRequest(channelUrl)
    if (!raw) {
      throw new Error(`Cannot fetch ${this.filename} update info.`)
    }
    try {
      return parse(raw) as UpdateInfo
    } catch (error) {
      throw new Error(`Cannot parse ${this.filename} update info.`, { cause: error })
    }
  }

  resolveFiles(updateInfo: UpdateInfo): Array<ResolvedUpdateFileInfo> {
    const files = updateInfo.files?.length
      ? updateInfo.files
      : updateInfo.path
        ? [{ url: updateInfo.path, sha512: updateInfo.sha512 }]
        : []
    if (!files.length) {
      throw new Error(`No update files found in ${this.filename}.`)
    }
    return files.map((fileInfo) => {
      if (!fileInfo.sha512 && !('sha2' in fileInfo && fileInfo.sha2)) {
        throw new Error(`Update file ${fileInfo.url} has no checksum.`)
      }
      return {
        url: new URL(fileInfo.url, this.baseUrl),
        info: fileInfo
      }
    })
  }
}

export function configureUpdateFeed(updater: AppUpdater, platform = process.platform): boolean {
  if (platform !== 'darwin' && platform !== 'win32') return false
  updater.setFeedURL({
    provider: 'custom',
    url: UPDATE_FEED_URLS[platform],
    updateProvider: CowooUpdateProvider
  } as unknown as Parameters<AppUpdater['setFeedURL']>[0])
  return true
}
