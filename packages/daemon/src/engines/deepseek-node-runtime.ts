import { chmod, mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { readEngineVersion } from '@cowoo/agent-engine'
import { downloadFile, unpackTarball } from './engine-download.js'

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

function runtimeInstallation(engineDir: string, platform: NodeJS.Platform, arch: string) {
  if ((platform !== 'darwin' && platform !== 'win32') || (arch !== 'arm64' && arch !== 'x64'))
    return
  const windows = platform === 'win32'
  const runtime = `node-${version}-${platform}-${arch}`
  const executableName = windows ? 'node.exe' : 'node'
  const target = join(engineDir, runtime)
  return {
    windows,
    runtime,
    archive: windows ? `win-${arch}/node.exe` : `${runtime}.tar.gz`,
    checksum: checksums[`${platform}-${arch}`],
    target,
    executableName,
    executable: join(target, executableName)
  }
}

export async function installedDeepSeekNodeRuntime(engineDir: string): Promise<string | undefined> {
  const installation = runtimeInstallation(engineDir, process.platform, process.arch)
  if (installation && (await isFile(installation.executable))) return installation.executable
}

export async function prepareDeepSeekNodeRuntime(
  engineDir: string,
  signal?: AbortSignal,
  platform = process.platform,
  arch = process.arch
): Promise<string | undefined> {
  const installation = runtimeInstallation(engineDir, platform, arch)
  if (!installation) return
  signal?.throwIfAborted()
  const { windows, runtime, archive, target, executableName, executable, checksum } = installation
  if (await isFile(executable)) {
    signal?.throwIfAborted()
    return executable
  }

  await mkdir(engineDir, { recursive: true })
  const stage = await mkdtemp(join(engineDir, '.node-'))
  let promoted = false
  try {
    const payload = join(stage, windows ? executableName : 'node.tar.gz')
    await downloadFile(
      `https://nodejs.org/dist/${version}/${archive}`,
      payload,
      { algorithm: 'sha256', digest: checksum },
      120_000,
      signal
    )
    const candidate = join(stage, executableName)
    if (!windows) {
      await unpackTarball(payload, stage, [`${runtime}/bin/node`], signal)
      await rename(join(stage, runtime, 'bin', 'node'), candidate)
      await chmod(candidate, 0o755)
      await rm(join(stage, runtime), { recursive: true, force: true })
      await rm(payload)
    }
    const downloadedVersion = await readEngineVersion(candidate, undefined, undefined, signal)
    signal?.throwIfAborted()
    if (downloadedVersion !== version)
      throw new Error('The downloaded Node.js runtime for DeepSeek Harness could not start.')
    try {
      await rename(stage, target)
      promoted = true
    } catch (error) {
      if (!(await isFile(executable))) throw error
    }
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
  if (signal?.aborted && promoted) await rm(target, { recursive: true, force: true })
  signal?.throwIfAborted()
  return executable
}
