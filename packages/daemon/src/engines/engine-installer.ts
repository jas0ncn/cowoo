import { chmod, mkdir, mkdtemp, realpath, rename, rm, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { readEngineVersion } from '@cowoo/agent-engine'
import type { EngineKind } from '@cowoo/shared'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { prepareDeepSeekNodeRuntime } from './deepseek-node-runtime.js'
import { engineInstallSource, installEnginePayload } from './engine-install-sources.js'

export class EngineInstaller {
  private readonly installing = new Map<EngineKind, Promise<string>>()
  private readonly root: string
  private deepSeekNodeDownload?: Promise<string | undefined>

  constructor(paths: CowooPaths) {
    this.root = join(paths.rootDir, 'engines')
  }

  supports(engine: EngineKind): boolean {
    return Boolean(engineInstallSource(engine, process.platform, process.arch))
  }

  readonly resolveNodeExecutable = async (
    engine: EngineKind,
    signal?: AbortSignal
  ): Promise<string | undefined> => {
    if (engine !== 'deepseek_harness') return
    signal?.throwIfAborted()
    const pending = (this.deepSeekNodeDownload ??= prepareDeepSeekNodeRuntime(
      join(this.root, engine)
    ).finally(() => {
      this.deepSeekNodeDownload = undefined
    }))
    if (!signal) return pending
    // A cancelled turn stops waiting without interrupting other users of the same download.
    return new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      void pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    })
  }

  install(engine: EngineKind): Promise<string> {
    const current = this.installing.get(engine)
    if (current) return current
    const pending = this.installNew(engine).finally(() => this.installing.delete(engine))
    this.installing.set(engine, pending)
    return pending
  }

  private async installNew(engine: EngineKind): Promise<string> {
    const source = engineInstallSource(engine, process.platform, process.arch)
    if (!source)
      throw new Error('Automatic installation is unavailable for this engine on this platform.')

    const engineDir = join(this.root, engine)
    await mkdir(engineDir, { recursive: true })
    const stage = await mkdtemp(join(engineDir, '.install-'))
    try {
      const executable = await installEnginePayload(source, stage)
      const realStage = await realpath(stage)
      const realExecutable = await realpath(executable)
      const entry = relative(realStage, realExecutable)
      if (
        !entry ||
        entry === '..' ||
        entry.startsWith('..' + sep) ||
        isAbsolute(entry) ||
        !(await stat(realExecutable)).isFile()
      ) {
        throw new Error('The installed executable is outside the engine directory.')
      }
      if (process.platform !== 'win32') await chmod(realExecutable, 0o755)
      const nodeExecutable = await this.resolveNodeExecutable(engine)
      if (!(await readEngineVersion(realExecutable, undefined, nodeExecutable))) {
        throw new Error('The downloaded engine could not run its version check.')
      }
      const installed = join(engineDir, basename(stage).slice(1))
      await rename(stage, installed)
      return join(installed, entry)
    } finally {
      await rm(stage, { recursive: true, force: true })
    }
  }
}
