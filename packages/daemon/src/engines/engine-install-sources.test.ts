import { EventEmitter } from 'node:events'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { engineInstallSource, installEnginePayload } from './engine-install-sources.js'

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
