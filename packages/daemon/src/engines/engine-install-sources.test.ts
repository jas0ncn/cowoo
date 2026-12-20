import { EventEmitter } from 'node:events'
import { access, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { create as createTar } from 'tar'
import { expect, it, vi } from 'vitest'
import {
  engineInstallSource,
  installEnginePayload,
  readManagedEngineReleaseVersion
} from './engine-install-sources.js'

const { runNpm, downloadFile, readOfficialDownload } = vi.hoisted(() => ({
  runNpm: vi.fn(),
  downloadFile: vi.fn(),
  readOfficialDownload: vi.fn()
}))

vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>()
  const { promisify } = await import('node:util')
  return {
    ...original,
    execFile: Object.assign(vi.fn(), { [promisify.custom]: runNpm })
  }
})

vi.mock('./engine-download.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./engine-download.js')>()),
  downloadFile,
  readOfficialDownload
}))

it.each([
  ['darwin', 'arm64', '@opencode/cli-darwin-arm64', 'bin/opencode'],
  ['darwin', 'x64', '@opencode/cli-darwin-x64', 'bin/opencode'],
  ['win32', 'x64', '@opencode/cli-windows-x64', 'bin/opencode.exe']
] as const)('installs OpenCode v2 CLI packages on %s %s', (platform, arch, packageName, entry) => {
  expect(engineInstallSource('opencode', platform, arch)).toMatchObject({
    packageName,
    bin: 'opencode',
    entry
  })
})

it.each([
  ['win32', 'x64'],
  ['darwin', 'x64'],
  ['darwin', 'arm64']
] as const)(
  'retries DSH dependencies via npm after the mirror fails on %s %s',
  async (platform, arch) => {
    vi.clearAllMocks()
    const stage = await mkdtemp(join(tmpdir(), 'cowoo-dsh-registry-'))
    const rootRelease = 'https://registry.npmjs.org/@deepseek-ai/dsh/-/dsh-1.2.3.tgz'
    const modules = join(stage, 'node_modules')
    const packageDir = join(modules, '@deepseek-ai', 'dsh')
    const seenRegistries: string[] = []
    try {
      readOfficialDownload.mockResolvedValue(
        Response.json({
          version: '1.2.3',
          dist: { tarball: rootRelease, integrity: `sha512-${Buffer.alloc(64).toString('base64')}` }
        })
      )
      downloadFile.mockImplementation((_url, path) => writeFile(path, 'verified archive fixture'))
      runNpm.mockImplementation((_command, args, options) => {
        const registry = args.find((arg: string) => arg.startsWith('--registry='))
        seenRegistries.push(registry)
        const child = new EventEmitter()
        const install = async () => {
          expect(options.timeout).toBeUndefined()
          if (registry.endsWith('npmmirror.com')) {
            await mkdir(modules)
            await writeFile(join(modules, 'staged-dependency'), 'partial install')
            throw new Error('Mirror dependency unavailable')
          }
          await expect(access(join(modules, 'staged-dependency'))).rejects.toMatchObject({
            code: 'ENOENT'
          })
          await mkdir(packageDir, { recursive: true })
          await mkdir(join(stage, 'npm-cache'), { recursive: true })
          await writeFile(
            join(packageDir, 'package.json'),
            JSON.stringify({ bin: { dsh: 'bin.js' } })
          )
          await writeFile(join(packageDir, 'bin.js'), '')
        }
        return Object.assign(
          install().finally(() => child.emit('close')),
          { child }
        )
      })
      const source = engineInstallSource('deepseek_harness', platform, arch)!
      await expect(installEnginePayload(source, stage)).resolves.toBe(join(packageDir, 'bin.js'))
      expect(readOfficialDownload).toHaveBeenCalledWith(
        'https://registry.npmjs.org/%40deepseek-ai%2Fdsh/latest',
        15_000,
        undefined
      )
      expect(downloadFile).toHaveBeenCalledWith(
        rootRelease,
        join(stage, 'engine.tgz'),
        {
          algorithm: 'sha512',
          digest: Buffer.alloc(64).toString('hex')
        },
        undefined,
        undefined
      )
      expect(seenRegistries).toEqual([
        '--registry=https://registry.npmmirror.com',
        '--registry=https://registry.npmjs.org'
      ])
    } finally {
      await rm(stage, { recursive: true, force: true })
    }
  }
)

const TRAE_DIGEST = 'a'.repeat(64)

function traeManifest(artifacts: Array<{ platform: string; url: string; sha256: string }>) {
  return Response.json({ version: '0.226.0', artifacts })
}

function makeStoredZip(name: string, content: Buffer, externalAttr = 0): Buffer {
  const nameBuf = Buffer.from(name, 'utf8')
  const crcTable = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crcTable[i] = c >>> 0
  }
  let crc = 0xffffffff
  for (const byte of content) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  crc = (crc ^ 0xffffffff) >>> 0

  const localHeader = Buffer.alloc(30)
  localHeader.writeUInt32LE(0x04034b50, 0)
  localHeader.writeUInt16LE(20, 4)
  localHeader.writeUInt32LE(crc, 14)
  localHeader.writeUInt32LE(content.length, 18)
  localHeader.writeUInt32LE(content.length, 22)
  localHeader.writeUInt16LE(nameBuf.length, 26)

  const centralHeader = Buffer.alloc(46)
  centralHeader.writeUInt32LE(0x02014b50, 0)
  centralHeader.writeUInt16LE((3 << 8) | 20, 4)
  centralHeader.writeUInt16LE(20, 6)
  centralHeader.writeUInt32LE(crc, 16)
  centralHeader.writeUInt32LE(content.length, 20)
  centralHeader.writeUInt32LE(content.length, 24)
  centralHeader.writeUInt16LE(nameBuf.length, 28)
  centralHeader.writeUInt32LE(externalAttr >>> 0, 38)

  const centralOffset = localHeader.length + nameBuf.length + content.length
  const centralSize = centralHeader.length + nameBuf.length
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(centralOffset, 16)

  return Buffer.concat([localHeader, nameBuf, content, centralHeader, nameBuf, eocd])
}

it('resolves TRAE CLI install sources on supported platforms only', () => {
  expect(engineInstallSource('trae', 'darwin', 'arm64')).toEqual({ vendor: 'trae' })
  expect(engineInstallSource('trae', 'darwin', 'x64')).toEqual({ vendor: 'trae' })
  expect(engineInstallSource('trae', 'win32', 'x64')).toEqual({ vendor: 'trae' })
  expect(engineInstallSource('trae', 'win32', 'arm64')).toBeUndefined()
  expect(engineInstallSource('trae', 'linux', 'x64')).toBeUndefined()
})

it('validates TRAE CLI manifest origin, path prefix, and platform mapping', async () => {
  vi.clearAllMocks()
  readOfficialDownload.mockResolvedValueOnce(
    traeManifest([
      {
        platform: 'macos-aarch64',
        url: 'https://lf-cdn.trae.com.cn/obj/trae-com-cn/trae-cli/v2/releases/0.226.0/traex-macos-aarch64.tar.gz',
        sha256: TRAE_DIGEST
      }
    ])
  )
  await expect(readManagedEngineReleaseVersion('trae', 'darwin', 'arm64')).resolves.toBe('0.226.0')

  readOfficialDownload.mockResolvedValueOnce(
    traeManifest([
      {
        platform: 'macos-x86_64',
        url: 'https://evil.example/obj/trae-com-cn/trae-cli/v2/releases/0.226.0/traex.tar.gz',
        sha256: TRAE_DIGEST
      }
    ])
  )
  await expect(readManagedEngineReleaseVersion('trae', 'darwin', 'x64')).rejects.toThrow(
    'unexpected download URL'
  )

  readOfficialDownload.mockResolvedValueOnce(
    traeManifest([
      {
        platform: 'windows-x86_64',
        url: 'https://lf-cdn.trae.com.cn/other/path/traex.zip',
        sha256: TRAE_DIGEST
      }
    ])
  )
  await expect(readManagedEngineReleaseVersion('trae', 'win32', 'x64')).rejects.toThrow(
    'unexpected download URL'
  )
})

it('unpacks macOS TRAE CLI tarball and marks binaries executable', async () => {
  vi.clearAllMocks()
  const root = await mkdtemp(join(tmpdir(), 'cowoo-trae-macos-'))
  const sourceDir = join(root, 'src')
  const stage = join(root, 'stage')
  const tarball = join(root, 'fixture.tar.gz')
  try {
    await mkdir(join(sourceDir, 'dependencies'), { recursive: true })
    await mkdir(stage, { recursive: true })
    await writeFile(join(sourceDir, 'traex'), '#!/bin/sh\necho traecli 0.226.0\n', { mode: 0o644 })
    await writeFile(join(sourceDir, 'traex-code-mode-host'), 'helper', { mode: 0o644 })
    await writeFile(join(sourceDir, 'dependencies', 'rg'), 'rg-bin', { mode: 0o644 })
    await createTar({ gzip: true, file: tarball, cwd: sourceDir }, [
      'traex',
      'traex-code-mode-host',
      'dependencies/rg'
    ])

    const url =
      'https://lf-cdn.trae.com.cn/obj/trae-com-cn/trae-cli/v2/releases/0.226.0/traex-macos-aarch64.tar.gz'
    readOfficialDownload.mockResolvedValueOnce(
      traeManifest([{ platform: 'macos-aarch64', url, sha256: TRAE_DIGEST }])
    )
    downloadFile.mockImplementationOnce(async (_url, dest) => {
      const { copyFile } = await import('node:fs/promises')
      await copyFile(tarball, dest)
    })

    const executable = await installEnginePayload(
      { vendor: 'trae' },
      stage,
      undefined,
      'darwin',
      'arm64'
    )
    expect(executable).toBe(join(stage, 'traex'))
    expect(downloadFile).toHaveBeenCalledWith(
      url,
      join(stage, 'traex.tar.gz'),
      { algorithm: 'sha256', digest: TRAE_DIGEST },
      undefined,
      undefined
    )
    expect((await stat(join(stage, 'traex'))).mode & 0o111).not.toBe(0)
    expect((await stat(join(stage, 'traex-code-mode-host'))).mode & 0o111).not.toBe(0)
    expect((await stat(join(stage, 'dependencies', 'rg'))).mode & 0o111).not.toBe(0)
    await expect(access(join(stage, 'traex.tar.gz'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('unpacks Windows TRAE CLI zip and rejects symbolic link entries', async () => {
  vi.clearAllMocks()
  const root = await mkdtemp(join(tmpdir(), 'cowoo-trae-win-'))
  const stageOk = join(root, 'stage-ok')
  const stageBad = join(root, 'stage-bad')
  try {
    await mkdir(stageOk, { recursive: true })
    await mkdir(stageBad, { recursive: true })
    const url =
      'https://lf-cdn.trae.com.cn/obj/trae-com-cn/trae-cli/v2/releases/0.226.0/traex-windows-x86_64.zip'

    readOfficialDownload.mockResolvedValueOnce(
      traeManifest([{ platform: 'windows-x86_64', url, sha256: TRAE_DIGEST }])
    )
    downloadFile.mockImplementationOnce((_url, dest) =>
      writeFile(dest, makeStoredZip('traex.exe', Buffer.from('MZ')))
    )
    await expect(
      installEnginePayload({ vendor: 'trae' }, stageOk, undefined, 'win32', 'x64')
    ).resolves.toBe(join(stageOk, 'traex.exe'))

    readOfficialDownload.mockResolvedValueOnce(
      traeManifest([{ platform: 'windows-x86_64', url, sha256: TRAE_DIGEST }])
    )
    downloadFile.mockImplementationOnce((_url, dest) =>
      writeFile(dest, makeStoredZip('traex.exe', Buffer.from('/etc/passwd'), 0o120777 << 16))
    )
    await expect(
      installEnginePayload({ vendor: 'trae' }, stageBad, undefined, 'win32', 'x64')
    ).rejects.toThrow('symbolic links')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
