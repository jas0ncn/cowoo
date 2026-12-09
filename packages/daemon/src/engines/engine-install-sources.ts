import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { access, readFile, rename, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import type { EngineKind } from '@cowoo/shared'
import extractZip from 'extract-zip'
import { extract } from 'tar'
import { z } from 'zod'

const execFileAsync = promisify(execFile)
const require = createRequire(import.meta.url)
const AGY_RELEASES = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app'
const CURSOR_ARCHIVES = 'https://downloads.cursor.com/lab/'
const NPM_BIN = z.object({ bin: z.union([z.string(), z.record(z.string(), z.string())]) })
const NpmRelease = z.object({
  dist: z.object({ tarball: z.url(), integrity: z.string() })
})
const AgyRelease = z.object({ url: z.url(), sha512: z.string().regex(/^[a-f0-9]{128}$/i) })

type Platform = 'darwin' | 'win32'
type Arch = 'x64' | 'arm64'
type InstallSource =
  | { packageName: string; bin: string; entry?: string }
  | { vendor: 'antigravity' | 'cursor' }

export function engineInstallSource(
  engine: EngineKind,
  platform: NodeJS.Platform,
  arch: string
): InstallSource | undefined {
  if ((platform !== 'darwin' && platform !== 'win32') || (arch !== 'x64' && arch !== 'arm64'))
    return
  const exe = platform === 'win32' ? '.exe' : ''
  switch (engine) {
    case 'claude':
      return {
        packageName: '@anthropic-ai/claude-code-' + platform + '-' + arch,
        bin: 'claude',
        entry: 'claude' + exe
      }
    case 'codex':
      return { packageName: '@openai/codex', bin: 'codex' }
    case 'pi':
      return { packageName: '@earendil-works/pi-coding-agent', bin: 'pi' }
    case 'opencode':
      return {
        packageName: 'opencode-' + (platform === 'win32' ? 'windows' : 'darwin') + '-' + arch,
        bin: 'opencode',
        entry: 'bin/opencode' + exe
      }
    case 'deepseek_harness':
      return { packageName: '@deepseek-ai/dsh', bin: 'dsh' }
    case 'codebuddy':
      return { packageName: '@tencent-ai/codebuddy-code', bin: 'codebuddy' }
    case 'antigravity':
    case 'cursor':
      return { vendor: engine }
  }
}

async function readOfficialDownload(url: string, timeout: number): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout), redirect: 'error' })
  if (!response.ok || !response.body)
    throw new Error('Engine download returned HTTP ' + response.status + '.')
  return response
}

export async function downloadFile(
  url: string,
  file: string,
  checksum: { algorithm: 'sha256' | 'sha512'; digest: string },
  timeout = 480_000
): Promise<void> {
  const response = await readOfficialDownload(url, timeout)
  await pipeline(Readable.from(response.body!), createWriteStream(file, { flags: 'wx' }))
  const hash = createHash(checksum.algorithm)
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  if (hash.digest('hex') !== checksum.digest.toLowerCase()) {
    throw new Error('The engine download did not match its published checksum.')
  }
}

export async function unpackTarball(file: string, dir: string, files?: string[]): Promise<void> {
  await extract(
    {
      file,
      cwd: dir,
      strict: true,
      filter: (_path, entry) =>
        'type' in entry && (entry.type === 'File' || entry.type === 'Directory')
    },
    files ?? []
  )
}

async function installAgy(dir: string, platform: Platform, arch: Arch): Promise<string> {
  const target =
    (platform === 'win32' ? 'windows' : 'darwin') + '_' + (arch === 'x64' ? 'amd64' : 'arm64')
  const response = await readOfficialDownload(
    AGY_RELEASES + '/manifests/' + target + '.json',
    15_000
  )
  const { url, sha512 } = AgyRelease.parse(await response.json())
  const asset = new URL(url)
  if (
    asset.origin !== 'https://storage.googleapis.com' ||
    !asset.pathname.startsWith('/antigravity-public/antigravity-cli/')
  ) {
    throw new Error('Antigravity returned an unexpected download URL.')
  }
  const payload = join(dir, 'agy-download')
  await downloadFile(url, payload, { algorithm: 'sha512', digest: sha512 })
  if (platform === 'win32') {
    const executable = join(dir, 'agy.exe')
    await rename(payload, executable)
    return executable
  }
  await unpackTarball(payload, dir, ['antigravity'])
  await rm(payload)
  const executable = join(dir, 'agy')
  await rename(join(dir, 'antigravity'), executable)
  return executable
}

async function installCursor(dir: string, platform: Platform, arch: Arch): Promise<string> {
  // Read the release URL from the official installer without running the script.
  const response = await fetch(
    platform === 'win32' ? 'https://cursor.com/install?win32=true' : 'https://cursor.com/install',
    {
      signal: AbortSignal.timeout(15_000)
    }
  )
  if (!response.ok || new URL(response.url).hostname !== 'cursor.com')
    throw new Error('Unable to resolve Cursor CLI release.')
  const build =
    /https:\/\/downloads\.cursor\.com\/lab\/(\d{4}\.\d{2}\.\d{2}(?:-\d{2}-\d{2}-\d{2})?-[a-f0-9]+)\//.exec(
      await response.text()
    )?.[1]
  if (!build) throw new Error('Cursor did not report a supported release.')
  const windows = platform === 'win32'
  const archiveName = windows ? 'agent-cli-package.zip' : 'agent-cli-package.tar.gz'
  const archive = join(dir, archiveName)
  const url = CURSOR_ARCHIVES + [build, windows ? 'windows' : 'darwin', arch, archiveName].join('/')
  const checksum = await readOfficialDownload(url + '.sha256', 15_000)
  const digest = /^\s*([a-f0-9]{64})(?=\s|$)/i.exec(await checksum.text())?.[1]
  if (!digest) throw new Error('Cursor did not report a valid download checksum.')
  await downloadFile(url, archive, { algorithm: 'sha256', digest })
  if (windows) {
    await extractZip(archive, {
      dir,
      onEntry: (entry) => {
        if (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) {
          throw new Error('Engine archives cannot contain symbolic links.')
        }
      }
    })
  } else await unpackTarball(archive, dir)
  await rm(archive)
  return join(dir, 'dist-package', windows ? 'index.js' : 'cursor-agent')
}

async function installNpmPackage(
  dir: string,
  source: Extract<InstallSource, { packageName: string }>
): Promise<string> {
  const npm = join(dirname(require.resolve('npm/package.json')), 'bin', 'npm-cli.js')
  const cache = join(dir, 'npm-cache')
  // Do not load shell/user npm settings or run package lifecycle scripts.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key))
  )
  try {
    await execFileAsync(
      process.execPath,
      [
        npm,
        'install',
        source.packageName + '@latest',
        '--prefix',
        dir,
        '--cache',
        cache,
        '--registry=https://registry.npmjs.org',
        '--userconfig=' + join(dir, '.user-npmrc'),
        '--globalconfig=' + join(dir, '.global-npmrc'),
        '--ignore-scripts',
        '--no-save',
        '--no-package-lock',
        '--no-audit',
        '--no-fund',
        '--loglevel=error'
      ],
      { cwd: dir, env, timeout: 180_000, windowsHide: true }
    )
  } catch {
    throw new Error('npm could not download ' + source.packageName + '.')
  }
  await rm(cache, { recursive: true, force: true })

  const packageDir = join(dir, 'node_modules', source.packageName)
  const { bin } = NPM_BIN.parse(
    JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf8'))
  )
  const entry = typeof bin === 'string' ? bin : bin[source.bin]
  if (!entry) throw new Error('The package does not declare the expected executable.')
  return join(packageDir, entry)
}

async function installNpmBinary(dir: string, packageName: string, entry: string): Promise<string> {
  const metadata = await readOfficialDownload(
    'https://registry.npmjs.org/' + encodeURIComponent(packageName) + '/latest',
    15_000
  )
  const { dist } = NpmRelease.parse(await metadata.json())
  const digest = /^sha512-([a-z0-9+/=]+)$/i.exec(dist.integrity)?.[1]
  if (new URL(dist.tarball).origin !== 'https://registry.npmjs.org' || !digest) {
    throw new Error('The npm release did not provide a supported download and checksum.')
  }
  const archive = join(dir, 'engine.tgz')
  await downloadFile(dist.tarball, archive, {
    algorithm: 'sha512',
    digest: Buffer.from(digest, 'base64').toString('hex')
  })
  await unpackTarball(archive, dir)
  await rm(archive)
  return join(dir, 'package', entry)
}

export async function installEnginePayload(
  source: InstallSource,
  dir: string,
  platform = process.platform as Platform,
  arch = process.arch as Arch
): Promise<string> {
  const path =
    'packageName' in source
      ? source.entry
        ? await installNpmBinary(dir, source.packageName, source.entry)
        : await installNpmPackage(dir, source)
      : source.vendor === 'antigravity'
        ? await installAgy(dir, platform, arch)
        : await installCursor(dir, platform, arch)
  await access(path)
  return path
}
