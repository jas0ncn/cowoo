import { randomUUID } from 'node:crypto'
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  stat
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { readEngineVersion } from '@cowoo/agent-engine'
import type { EngineInstallPreview, EngineKind, EngineManagedInstallation } from '@cowoo/shared'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import {
  installedDeepSeekNodeRuntime,
  prepareDeepSeekNodeRuntime
} from './deepseek-node-runtime.js'
import { engineInstallSource, installEnginePayload } from './engine-install-sources.js'

export class EngineInstaller {
  private readonly installing = new Map<EngineKind, Promise<EngineManagedInstallation>>()
  private readonly root: string
  private readonly shutdown = new AbortController()
  private deepSeekNodeDownload?: Promise<string | undefined>

  constructor(paths: CowooPaths) {
    this.root = join(paths.rootDir, 'engines')
  }

  supports(engine: EngineKind): boolean {
    return Boolean(engineInstallSource(engine, process.platform, process.arch))
  }

  async stop(): Promise<void> {
    this.shutdown.abort(new Error('Daemon shutting down'))
    await Promise.allSettled([...this.installing.values(), this.deepSeekNodeDownload])
  }

  readonly resolveInstalledNode = async (engine: EngineKind) => {
    if (engine === 'deepseek_harness') return installedDeepSeekNodeRuntime(join(this.root, engine))
  }

  async preview(engine: EngineKind, selectsManaged: boolean): Promise<EngineInstallPreview | null> {
    const source = engineInstallSource(engine, process.platform, process.arch)
    if (!source) return null
    return {
      ...('packageName' in source
        ? { source: 'npm' as const, packageName: source.packageName }
        : { source: source.vendor }),
      ...(engine === 'deepseek_harness' &&
        !(await this.resolveInstalledNode(engine)) && {
          runtime: 'node' as const
        }),
      installDirectory: join(this.root, engine, 'managed'),
      selectsManaged,
      requiresSignIn: engine !== 'pi' && engine !== 'opencode'
    }
  }

  readonly resolveNodeExecutable = async (
    engine: EngineKind,
    signal?: AbortSignal
  ): Promise<string | undefined> => {
    if (engine !== 'deepseek_harness') return
    signal?.throwIfAborted()
    this.shutdown.signal.throwIfAborted()
    const pending = (this.deepSeekNodeDownload ??= prepareDeepSeekNodeRuntime(
      join(this.root, engine),
      this.shutdown.signal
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

  install(engine: EngineKind): Promise<EngineManagedInstallation> {
    const current = this.installing.get(engine)
    if (current) return current
    const pending = this.installNew(engine).finally(() => this.installing.delete(engine))
    this.installing.set(engine, pending)
    return pending
  }

  private async engineDirectory(engine: EngineKind, create = false): Promise<string> {
    const home = dirname(this.root)
    if (create) await mkdir(home, { recursive: true })
    let directory = await realpath(home)
    for (const name of ['engines', engine]) {
      directory = join(directory, name)
      if (create) await mkdir(directory, { recursive: true })
      const entry = await lstat(directory)
      if (!entry.isDirectory() || entry.isSymbolicLink()) {
        throw new Error('The engine installation directory must be a regular directory.')
      }
    }
    return directory
  }

  private async managedDirectory(engine: EngineKind, create = false): Promise<string> {
    const directory = join(await this.engineDirectory(engine, create), 'managed')
    if (create) await mkdir(directory, { recursive: true })
    if (!(await lstat(directory)).isDirectory()) {
      throw new Error('The engine installation directory must be a regular directory.')
    }
    return directory
  }

  async legacyInstallationDirectory(
    engine: EngineKind,
    executablePath: string
  ): Promise<string | undefined> {
    if (!isAbsolute(executablePath) || !/[/\\]install-[a-zA-Z0-9]{6}[/\\]/u.test(executablePath))
      return
    const source = engineInstallSource(engine, process.platform, process.arch)
    if (!source) return
    try {
      const root = await this.engineDirectory(engine)
      const lexical = relative(join(this.root, engine), executablePath)
      const path = lexical.startsWith('install-') ? lexical : relative(root, executablePath)
      const [folder, ...parts] = path.split(sep)
      if (!folder || !/^install-[a-zA-Z0-9]{6}$/u.test(folder) || !parts.length) return
      const directory = join(root, folder)
      const entry = join(directory, ...parts)
      if (!(await lstat(directory)).isDirectory() || !(await lstat(entry)).isFile()) return
      if ((await realpath(executablePath)) !== entry) return

      let expected: string
      if ('vendor' in source) {
        expected =
          source.vendor === 'cursor'
            ? join('dist-package', process.platform === 'win32' ? 'index.js' : 'cursor-agent')
            : source.vendor === 'trae'
              ? process.platform === 'win32'
                ? 'traex.exe'
                : 'traex'
              : process.platform === 'win32'
                ? 'agy.exe'
                : 'agy'
      } else if (source.entry && engine !== 'codex') {
        expected = join('package', source.entry)
      } else {
        const packageDir = join(directory, 'node_modules', source.packageName)
        if ((await realpath(packageDir)) !== packageDir) return
        const manifest = join(packageDir, 'package.json')
        const info = await lstat(manifest)
        if (!info.isFile() || info.size > 131_072) return
        const metadata = JSON.parse(await readFile(manifest, 'utf8'))
        const bin = typeof metadata.bin === 'string' ? metadata.bin : metadata.bin?.[source.bin]
        if (metadata.name !== source.packageName || typeof bin !== 'string' || isAbsolute(bin))
          return
        if (relative(packageDir, join(packageDir, bin)).startsWith('..')) return
        expected = join('node_modules', source.packageName, bin)
      }
      return path === join(folder, expected) ? directory : undefined
    } catch {
      return undefined
    }
  }

  async uninstall(
    engine: EngineKind,
    deactivate: () => void | Promise<void>,
    installation?: EngineManagedInstallation
  ): Promise<void> {
    const directories: string[] = []
    const legacy = installation?.legacyExecutablePath
    if (legacy) {
      const directory = await this.legacyInstallationDirectory(engine, legacy)
      if (directory) directories.push(directory)
    }
    if (!legacy || legacy !== installation?.executablePath) {
      try {
        directories.push(await this.managedDirectory(engine))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    const renamed: { from: string; to: string }[] = []
    try {
      for (const from of directories) {
        const to = join(dirname(from), `.removed-${randomUUID()}`)
        await rename(from, to)
        renamed.push({ from, to })
      }
      await deactivate()
    } catch (error) {
      for (const { from, to } of renamed.toReversed()) await rename(to, from)
      throw error
    }
    await Promise.all(renamed.map(({ to }) => rm(to, { recursive: true, force: true })))
  }

  async ownsExecutable(engine: EngineKind, executablePath: string): Promise<boolean> {
    try {
      const entry = await realpath(executablePath)
      const directory = await this.managedDirectory(engine)
      const path = relative(directory, entry)
      if (/^install-[^/\\]+[/\\]/u.test(path) && (await stat(entry)).isFile()) return true
    } catch {}
    return Boolean(await this.legacyInstallationDirectory(engine, executablePath))
  }

  private async installNew(engine: EngineKind): Promise<EngineManagedInstallation> {
    const signal = this.shutdown.signal
    signal.throwIfAborted()
    const source = engineInstallSource(engine, process.platform, process.arch)
    if (!source)
      throw new Error('Automatic installation is unavailable for this engine on this platform.')

    const engineDir = await this.managedDirectory(engine, true)
    const stage = await mkdtemp(join(engineDir, '.install-'))
    const installed = join(engineDir, basename(stage).slice(1))
    let installation: EngineManagedInstallation
    try {
      signal.throwIfAborted()
      const executable = await installEnginePayload(source, stage, signal)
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
      const version = await readEngineVersion(realExecutable, undefined, nodeExecutable, signal)
      signal.throwIfAborted()
      if (!version) {
        throw new Error('The downloaded engine could not run its version check.')
      }
      await rename(stage, installed)
      installation = { executablePath: join(installed, entry), version }
    } finally {
      await rm(stage, { recursive: true, force: true })
    }
    if (signal.aborted) await rm(installed, { recursive: true, force: true })
    signal.throwIfAborted()
    return installation
  }
}
