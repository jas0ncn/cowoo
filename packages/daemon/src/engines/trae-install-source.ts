import { chmod, rm } from 'node:fs/promises'
import { join } from 'node:path'
import extractZip from 'extract-zip'
import { z } from 'zod'
import { downloadFile, readOfficialDownload, unpackTarball } from './engine-download.js'

const TRAE_ORIGIN = 'https://lf-cdn.trae.com.cn'
const TRAE_RELEASE_PREFIX = '/obj/trae-com-cn/trae-cli/v2/releases/'
const TRAE_MANIFEST = `${TRAE_ORIGIN}/obj/trae-com-cn/trae-cli/v2/public/stable/latest.json`

const TraeRelease = z.object({
  version: z.string().min(1),
  artifacts: z.array(
    z.object({
      platform: z.string().min(1),
      url: z.url(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/i)
    })
  )
})

export interface TraeReleaseMetadata {
  readonly version: string
  readonly url: string
  readonly checksum: { algorithm: 'sha256'; digest: string }
}

export async function readTraeRelease(
  platform: 'darwin' | 'win32',
  arch: 'x64' | 'arm64',
  signal?: AbortSignal
): Promise<TraeReleaseMetadata> {
  const target =
    platform === 'win32' ? 'windows-x86_64' : arch === 'x64' ? 'macos-x86_64' : 'macos-aarch64'
  const response = await readOfficialDownload(TRAE_MANIFEST, 15_000, signal)
  const { version, artifacts } = TraeRelease.parse(await response.json())
  const artifact = artifacts.find((entry) => entry.platform === target)
  if (!artifact) throw new Error('TRAE CLI did not publish a package for this platform.')
  const asset = new URL(artifact.url)
  if (asset.origin !== TRAE_ORIGIN || !asset.pathname.startsWith(TRAE_RELEASE_PREFIX)) {
    throw new Error('TRAE CLI returned an unexpected download URL.')
  }
  return { version, url: artifact.url, checksum: { algorithm: 'sha256', digest: artifact.sha256 } }
}

export async function installTraePayload(
  dir: string,
  platform: 'darwin' | 'win32',
  arch: 'x64' | 'arm64',
  signal?: AbortSignal
): Promise<string> {
  const windows = platform === 'win32'
  const release = await readTraeRelease(platform, arch, signal)
  const archive = join(dir, windows ? 'traex.zip' : 'traex.tar.gz')
  await downloadFile(release.url, archive, release.checksum, undefined, signal)
  signal?.throwIfAborted()
  if (windows) {
    await extractZip(archive, {
      dir,
      onEntry: (entry) => {
        signal?.throwIfAborted()
        if (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) {
          throw new Error('Engine archives cannot contain symbolic links.')
        }
      }
    })
    await rm(archive)
    return join(dir, 'traex.exe')
  }
  await unpackTarball(archive, dir, undefined, signal)
  await rm(archive)
  const executable = join(dir, 'traex')
  await chmod(executable, 0o755)
  for (const helper of [join(dir, 'traex-code-mode-host'), join(dir, 'dependencies', 'rg')]) {
    await chmod(helper, 0o755).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
  }
  return executable
}
