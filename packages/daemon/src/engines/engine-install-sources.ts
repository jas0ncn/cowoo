import { execFile } from 'node:child_process'
import { access, readFile, rename, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { EngineKind } from '@cowoo/shared'
import extractZip from 'extract-zip'
import { z } from 'zod'
import {
  downloadFile,
  downloadSignal,
  readOfficialDownload,
  unpackTarball
} from './engine-download.js'
import { installTraePayload, readTraeRelease } from './trae-install-source.js'

const execFileAsync = promisify(execFile)
const require = createRequire(import.meta.url)
const AGY_RELEASES = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app'
const CURSOR_ARCHIVES = 'https://downloads.cursor.com/lab/'
const NPM_REGISTRY = 'https://registry.npmjs.org'
const NPM_MIRROR = 'https://registry.npmmirror.com'
const NPM_BIN = z.object({ bin: z.union([z.string(), z.record(z.string(), z.string())]) })
const NpmRelease = z.object({
  version: z.string().min(1),
  dist: z.object({ tarball: z.url(), integrity: z.string() })
})
const AgyRelease = z.object({
  version: z.string().min(1),
  url: z.url(),
  sha512: z.string().regex(/^[a-f0-9]{128}$/i)
})

type Platform = 'darwin' | 'win32'
type Arch = 'x64' | 'arm64'
type InstallSource =
  | {
      packageName: string
      bin: string
      entry?: string
      tag?: string
      dependencyRegistry?: string
    }
  | { vendor: 'antigravity' | 'cursor' | 'trae' }

interface VerifiedReleaseMetadata {
  readonly version: string
  readonly url: string
  readonly checksum: { algorithm: 'sha256' | 'sha512'; digest: string }
}

export function engineInstallSource(
  engine: EngineKind,
  platform: NodeJS.Platform,
  arch: string
): InstallSource | undefined {
  if ((platform !== 'darwin' && platform !== 'win32') || (arch !== 'x64' && arch !== 'arm64'))
    return
  if (platform === 'win32' && arch !== 'x64') return
  const exe = platform === 'win32' ? '.exe' : ''
  switch (engine) {
    case 'claude':
      return {
        packageName: '@anthropic-ai/claude-code-' + platform + '-' + arch,
        bin: 'claude',
        entry: 'claude' + exe
      }
    case 'codex': {
      const target =
        platform === 'win32'
          ? 'x86_64-pc-windows-msvc'
          : `${arch === 'x64' ? 'x86_64' : 'aarch64'}-apple-darwin`
      return {
        packageName: '@openai/codex',
        bin: 'codex',
        tag: `${platform}-${arch}`,
        entry: `vendor/${target}/bin/codex${exe}`
      }
    }
    case 'pi':
      return { packageName: '@earendil-works/pi-coding-agent', bin: 'pi' }
    case 'opencode':
      return {
        packageName: '@opencode/cli-' + (platform === 'win32' ? 'windows' : platform) + '-' + arch,
        bin: 'opencode',
        entry: 'bin/opencode' + exe
      }
    case 'deepseek_harness':
      return {
        packageName: '@deepseek-ai/dsh',
        bin: 'dsh',
        dependencyRegistry: NPM_MIRROR
      }
    case 'codebuddy':
      return { packageName: '@tencent-ai/codebuddy-code', bin: 'codebuddy' }
    case 'antigravity':
    case 'cursor':
    case 'trae':
      return { vendor: engine }
  }
}

async function agyRelease(
  platform: Platform,
  arch: Arch,
  signal?: AbortSignal
): Promise<VerifiedReleaseMetadata> {
  const target =
    (platform === 'win32' ? 'windows' : 'darwin') + '_' + (arch === 'x64' ? 'amd64' : 'arm64')
  const response = await readOfficialDownload(
    AGY_RELEASES + '/manifests/' + target + '.json',
    15_000,
    signal
  )
  const { version, url, sha512 } = AgyRelease.parse(await response.json())
  const asset = new URL(url)
  if (
    asset.origin !== 'https://storage.googleapis.com' ||
    !asset.pathname.startsWith('/antigravity-public/antigravity-cli/')
  ) {
    throw new Error('Antigravity returned an unexpected download URL.')
  }
  return { version, url, checksum: { algorithm: 'sha512', digest: sha512 } }
}

async function installAgy(
  dir: string,
  platform: Platform,
  arch: Arch,
  signal?: AbortSignal
): Promise<string> {
  const release = await agyRelease(platform, arch, signal)
  const payload = join(dir, 'agy-download')
  await downloadFile(release.url, payload, release.checksum, undefined, signal)
  if (platform === 'win32') {
    const executable = join(dir, 'agy.exe')
    await rename(payload, executable)
    return executable
  }
  await unpackTarball(payload, dir, ['antigravity'], signal)
  await rm(payload)
  const executable = join(dir, 'agy')
  await rename(join(dir, 'antigravity'), executable)
  return executable
}

async function cursorRelease(
  platform: Platform,
  arch: Arch,
  signal?: AbortSignal
): Promise<VerifiedReleaseMetadata> {
  // Read the release URL from the official installer without running the script.
  const response = await fetch(
    platform === 'win32' ? 'https://cursor.com/install?win32=true' : 'https://cursor.com/install',
    {
      signal: downloadSignal(15_000, signal)
    }
  )
  if (!response.ok || new URL(response.url).origin !== 'https://cursor.com')
    throw new Error('Unable to resolve Cursor CLI release.')
  const build =
    /https:\/\/downloads\.cursor\.com\/lab\/(\d{4}\.\d{2}\.\d{2}(?:-\d{2}-\d{2}-\d{2})?-[a-f0-9]+)\//.exec(
      await response.text()
    )?.[1]
  if (!build) throw new Error('Cursor did not report a supported release.')
  const windows = platform === 'win32'
  const archiveName = windows ? 'agent-cli-package.zip' : 'agent-cli-package.tar.gz'
  const url = CURSOR_ARCHIVES + [build, windows ? 'windows' : 'darwin', arch, archiveName].join('/')
  const checksum = await readOfficialDownload(url + '.sha256', 15_000, signal)
  const digest = /^\s*([a-f0-9]{64})(?=\s|$)/i.exec(await checksum.text())?.[1]
  if (!digest) throw new Error('Cursor did not report a valid download checksum.')
  return { version: build, url, checksum: { algorithm: 'sha256', digest } }
}

async function installCursor(
  dir: string,
  platform: Platform,
  arch: Arch,
  signal?: AbortSignal
): Promise<string> {
  const windows = platform === 'win32'
  const release = await cursorRelease(platform, arch, signal)
  const archive = join(dir, windows ? 'agent-cli-package.zip' : 'agent-cli-package.tar.gz')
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
  } else await unpackTarball(archive, dir, undefined, signal)
  await rm(archive)
  return join(dir, 'dist-package', windows ? 'index.js' : 'cursor-agent')
}

async function installNpmPackage(
  dir: string,
  source: Extract<InstallSource, { packageName: string }>,
  signal?: AbortSignal
): Promise<string> {
  const npm = join(dirname(require.resolve('npm/package.json')), 'bin', 'npm-cli.js')
  const cache = join(dir, 'npm-cache')
  const archive = await downloadNpmRelease(dir, source.packageName, undefined, signal)
  // Do not load shell/user npm settings or run package lifecycle scripts.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key))
  )
  const registries = source.dependencyRegistry
    ? [source.dependencyRegistry, NPM_REGISTRY]
    : [NPM_REGISTRY]
  for (const registry of registries) {
    signal?.throwIfAborted()
    // Keep npm's per-request timeouts so a large dependency tree can finish downloading.
    const npmInstall = execFileAsync(
      process.execPath,
      [
        npm,
        'install',
        archive,
        '--prefix',
        dir,
        '--cache',
        cache,
        '--registry=' + registry,
        '--userconfig=' + join(dir, '.user-npmrc'),
        '--globalconfig=' + join(dir, '.global-npmrc'),
        '--ignore-scripts',
        '--allow-file=root',
        '--allow-git=none',
        '--allow-remote=none',
        '--no-save',
        '--no-package-lock',
        '--no-audit',
        '--no-fund',
        '--loglevel=error'
      ],
      {
        cwd: dir,
        env,
        windowsHide: true,
        signal,
        killSignal: 'SIGKILL'
      }
    )
    const closed = new Promise<void>((resolve) => npmInstall.child.once('close', () => resolve()))
    try {
      await npmInstall
      break
    } catch {
      signal?.throwIfAborted()
      if (registry === NPM_REGISTRY)
        throw new Error('npm could not download ' + source.packageName + '.')
    } finally {
      // An aborted exec callback can run before npm releases its executable and staged files.
      await closed
    }
    await rm(join(dir, 'node_modules'), { recursive: true, force: true })
  }
  await rm(cache, { recursive: true, force: true })
  await rm(archive)

  const packageDir = join(dir, 'node_modules', source.packageName)
  const { bin } = NPM_BIN.parse(
    JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf8'))
  )
  const entry = typeof bin === 'string' ? bin : bin[source.bin]
  if (!entry) throw new Error('The package does not declare the expected executable.')
  return join(packageDir, entry)
}

async function npmRelease(
  packageName: string,
  tag = 'latest',
  signal?: AbortSignal
): Promise<VerifiedReleaseMetadata> {
  const metadata = await readOfficialDownload(
    NPM_REGISTRY + '/' + encodeURIComponent(packageName) + '/' + tag,
    15_000,
    signal
  )
  const { version, dist } = NpmRelease.parse(await metadata.json())
  const integrity = /^sha512-([a-z0-9+/=]+)$/i.exec(dist.integrity)?.[1]
  const digest = integrity ? Buffer.from(integrity, 'base64') : null
  if (new URL(dist.tarball).origin !== NPM_REGISTRY || digest?.length !== 64) {
    throw new Error('The npm release did not provide a supported download and checksum.')
  }
  return {
    version:
      tag !== 'latest' && version.endsWith(`-${tag}`)
        ? version.slice(0, -(tag.length + 1))
        : version,
    url: dist.tarball,
    checksum: { algorithm: 'sha512', digest: digest.toString('hex') }
  }
}

async function downloadNpmRelease(
  dir: string,
  packageName: string,
  tag?: string,
  signal?: AbortSignal
): Promise<string> {
  const release = await npmRelease(packageName, tag, signal)
  const archive = join(dir, 'engine.tgz')
  await downloadFile(release.url, archive, release.checksum, undefined, signal)
  return archive
}

export async function readManagedEngineReleaseVersion(
  engine: EngineKind,
  platform = process.platform,
  arch = process.arch
): Promise<string | undefined> {
  if ((platform !== 'darwin' && platform !== 'win32') || (arch !== 'x64' && arch !== 'arm64'))
    return
  const source = engineInstallSource(engine, platform, arch)
  if (!source) return
  const release =
    'packageName' in source
      ? await npmRelease(source.packageName, source.tag)
      : source.vendor === 'antigravity'
        ? await agyRelease(platform, arch)
        : source.vendor === 'trae'
          ? await readTraeRelease(platform, arch)
          : await cursorRelease(platform, arch)
  return release.version
}

async function installNpmBinary(
  dir: string,
  packageName: string,
  entry: string,
  tag?: string,
  signal?: AbortSignal
): Promise<string> {
  const archive = await downloadNpmRelease(dir, packageName, tag, signal)
  await unpackTarball(archive, dir, undefined, signal)
  await rm(archive)
  return join(dir, 'package', entry)
}

export async function installEnginePayload(
  source: InstallSource,
  dir: string,
  signal?: AbortSignal,
  platform = process.platform as Platform,
  arch = process.arch as Arch
): Promise<string> {
  const path =
    'packageName' in source
      ? source.entry
        ? await installNpmBinary(dir, source.packageName, source.entry, source.tag, signal)
        : await installNpmPackage(dir, source, signal)
      : source.vendor === 'antigravity'
        ? await installAgy(dir, platform, arch, signal)
        : source.vendor === 'trae'
          ? await installTraePayload(dir, platform, arch, signal)
          : await installCursor(dir, platform, arch, signal)
  await access(path)
  return path
}
