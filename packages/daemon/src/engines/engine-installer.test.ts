import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { EngineInstaller } from './engine-installer.js'

const { installPayload, prepareNode } = vi.hoisted(() => ({
  installPayload: vi.fn(),
  prepareNode: vi.fn()
}))
vi.mock('./engine-install-sources.js', () => ({
  engineInstallSource: () => ({ packageName: 'test-package', bin: 'test-cli' }),
  installEnginePayload: installPayload
}))
vi.mock('./deepseek-node-runtime.js', () => ({ prepareDeepSeekNodeRuntime: prepareNode }))

let home: string
let installer: EngineInstaller

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'cowoo-engine-install-'))
  installer = new EngineInstaller(resolveCowooPaths(home))
  installPayload.mockReset()
  prepareNode.mockReset()
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

it('publishes a verified JavaScript executable under engines and shares simultaneous requests', async () => {
  installPayload.mockImplementation(async (_source, dir: string) => {
    const path = join(dir, 'cli.js')
    await writeFile(path, 'process.stdout.write("test-cli 1.0.0\\n")')
    return path
  })
  const first = installer.install('pi')
  expect(installer.install('pi')).toBe(first)

  const installed = await first
  expect(installPayload).toHaveBeenCalledOnce()
  expect(dirname(dirname(installed))).toBe(join(home, 'engines', 'pi'))
  expect(basename(installed)).toBe('cli.js')
  expect(await readdir(join(home, 'engines', 'pi'))).toHaveLength(1)
})

it('cleans up a failed installation and leaves the engine ready for a retry', async () => {
  installPayload.mockResolvedValueOnce(process.execPath)
  await expect(installer.install('codex')).rejects.toThrow('outside the engine directory')
  expect(await readdir(join(home, 'engines', 'codex'))).toEqual([])

  installPayload.mockImplementationOnce(async (_source, dir: string) => {
    const path = join(dir, 'cli.js')
    await writeFile(path, 'process.exitCode = 1')
    return path
  })
  await expect(installer.install('codex')).rejects.toThrow('could not run its version check')
  expect(await readdir(join(home, 'engines', 'codex'))).toEqual([])
})

it('shares Node provisioning for an installed DSH and allows a waiting turn to cancel', async () => {
  let finish!: (nodeExecutable: string) => void
  prepareNode.mockReturnValue(
    new Promise<string>((resolve) => {
      finish = resolve
    })
  )
  const controller = new AbortController()
  const turn = installer.resolveNodeExecutable('deepseek_harness', controller.signal)
  const refresh = installer.resolveNodeExecutable('deepseek_harness')
  controller.abort(new Error('Turn stopped'))
  await expect(turn).rejects.toThrow('Turn stopped')
  finish(process.execPath)
  await expect(refresh).resolves.toBe(process.execPath)
  expect(prepareNode).toHaveBeenCalledExactlyOnceWith(join(home, 'engines', 'deepseek_harness'))
})

it('verifies DSH with its standalone Node before publishing the engine', async () => {
  prepareNode.mockResolvedValue(process.execPath)
  installPayload.mockImplementation(async (_source, dir: string) => {
    const path = join(dir, 'cli.js')
    await writeFile(
      path,
      'if (process.env.ELECTRON_RUN_AS_NODE) process.exit(1); console.log("DSH 1.0.0")'
    )
    return path
  })
  vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
  try {
    const installed = await installer.install('deepseek_harness')
    expect(dirname(dirname(installed))).toBe(join(home, 'engines', 'deepseek_harness'))
    expect(prepareNode).toHaveBeenCalledExactlyOnceWith(join(home, 'engines', 'deepseek_harness'))
  } finally {
    vi.unstubAllEnvs()
  }
})
