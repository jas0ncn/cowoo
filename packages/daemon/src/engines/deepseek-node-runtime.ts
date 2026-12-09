import { chmod, mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { readEngineVersion } from '@cowoo/agent-engine'
import { downloadFile, unpackTarball } from './engine-install-sources.js'

const version = 'v24.18.1'
const checksums = {
  'darwin-arm64': 'eb02f7fab96d3d67de40c5ec8566096fcb4c2026728787683ae5a97eb612b941',
  'darwin-x64': '6fb20fceacbb157c2f95825b80df4a454a0f6d81cdcd7bb81eeae9147e0e76ec',
  'win32-arm64': '845fc4ce00780241667f92e8f7a3a679321a655dddb3b610f2d85693b17ddf28',
  'win32-x64': 'ac51903c4c111815d52280b1fdcc8da067cbb37e2fe1a765097b85c3292c8582'
} as const

async function isFile(path: string): Promise<boolean> {
  return stat(path).then(
    (entry) => entry.isFile(),
    () => false
  )
}

export async function prepareDeepSeekNodeRuntime(
  engineDir: string,
  platform = process.platform,
  arch = process.arch
): Promise<string | undefined> {
  if ((platform !== 'darwin' && platform !== 'win32') || (arch !== 'arm64' && arch !== 'x64'))
    return
  const windows = platform === 'win32'
  const runtime = `node-${version}-${platform}-${arch}`
  const archive = windows ? `win-${arch}/node.exe` : `${runtime}.tar.gz`
  const target = join(engineDir, runtime)
  const executableName = windows ? 'node.exe' : 'node'
  const executable = join(target, executableName)
  if (await isFile(executable)) return executable

  await mkdir(engineDir, { recursive: true })
  const stage = await mkdtemp(join(engineDir, '.node-'))
  try {
    const payload = join(stage, windows ? executableName : 'node.tar.gz')
    await downloadFile(
      `https://nodejs.org/dist/${version}/${archive}`,
      payload,
      { algorithm: 'sha256', digest: checksums[`${platform}-${arch}`] },
      120_000
    )
    const candidate = join(stage, executableName)
    if (!windows) {
      await unpackTarball(payload, stage, [`${runtime}/bin/node`])
      await rename(join(stage, runtime, 'bin', 'node'), candidate)
      await chmod(candidate, 0o755)
      await rm(join(stage, runtime), { recursive: true, force: true })
      await rm(payload)
    }
    if ((await readEngineVersion(candidate)) !== version)
      throw new Error('The downloaded Node.js runtime for DeepSeek Harness could not start.')
    try {
      await rename(stage, target)
    } catch (error) {
      if (!(await isFile(executable))) throw error
    }
    return executable
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
