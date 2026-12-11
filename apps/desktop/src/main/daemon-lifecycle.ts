import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  writeDiagnosticLog,
  DaemonRuntimeInfoSchema,
  diagnosticErrorCode,
  type DaemonRuntimeInfo
} from '@cowoo/shared'
import {
  ensureWindowsPrivateData,
  WINDOWS_PRIVATE_DATA_EXIT_CODE,
  WindowsPrivateDataError
} from '@cowoo/shared/windows-private-data'
import { app } from 'electron'
import { resolveMacDaemonEnvironment } from './mac-daemon-environment'
import { readWindowsDataDirectory } from './windows-data-directory.js'
import { stopWindowsDaemonChild, type WindowsDaemonShutdown } from './windows-daemon-shutdown.js'

const DAEMON_START_TIMEOUT_MS = 10_000
let packagedWindowsDataRoot: string | undefined

function windowsUserDataRoot(): string | undefined {
  if (process.platform === 'win32' && app.isPackaged) {
    const localAppData = process.env['LOCALAPPDATA'] || join(homedir(), 'AppData', 'Local')
    return (packagedWindowsDataRoot ??= readWindowsDataDirectory(localAppData))
  }
}

export function resolveCowooHome(): string {
  const windowsRoot = windowsUserDataRoot()
  const defaultRoot = windowsRoot ? join(windowsRoot, 'daemon') : join(homedir(), '.cowoo')
  return resolve(process.env['COWOO_HOME'] || defaultRoot)
}

function runtimeFilePath(cowooHome: string): string {
  return join(cowooHome, app.isPackaged ? 'daemon.json' : 'daemon-dev.json')
}

export function configureWindowsDesktopData(): void {
  if (process.platform !== 'win32') return
  const cowooHome = resolveCowooHome()
  const windowsRoot = windowsUserDataRoot()
  if (!windowsRoot) {
    ensureWindowsPrivateData([cowooHome], [runtimeFilePath(cowooHome)])
    return
  }
  const desktopData = join(windowsRoot, 'desktop')
  const defaultDaemonData = join(windowsRoot, 'daemon')
  const ownsNewDesktopData = !existsSync(desktopData)
  const ownsNewDaemonData =
    cowooHome.toLowerCase() === defaultDaemonData.toLowerCase() && !existsSync(cowooHome)
  ensureWindowsPrivateData([windowsRoot, desktopData, cowooHome], [runtimeFilePath(cowooHome)])
  if (ownsNewDesktopData) {
    writeFileSync(join(desktopData, '.cowoo-owned'), 'cowoo-desktop-data-v1', { flag: 'wx' })
  }
  if (ownsNewDaemonData) {
    writeFileSync(join(cowooHome, '.cowoo-owned'), 'cowoo-daemon-data-v1', { flag: 'wx' })
  }
  app.setPath('userData', desktopData)
  app.setPath('sessionData', desktopData)
}

function readRuntimeInfo(filePath: string): DaemonRuntimeInfo | null {
  if (!existsSync(filePath)) {
    return null
  }
  try {
    const parsed = DaemonRuntimeInfoSchema.safeParse(JSON.parse(readFileSync(filePath, 'utf8')))
    return parsed.success && parsed.data.host === '127.0.0.1' ? parsed.data : null
  } catch {
    return null
  }
}

async function isDaemonHealthy(info: DaemonRuntimeInfo): Promise<boolean> {
  try {
    const res = await fetch(`http://${info.host}:${info.port}/health`, {
      headers: { Authorization: `Bearer ${info.token}` },
      signal: AbortSignal.timeout(1_500)
    })
    return res.ok
  } catch {
    return false
  }
}

async function stopStaleDaemon(info: DaemonRuntimeInfo): Promise<void> {
  try {
    process.kill(info.pid, 'SIGTERM')
  } catch {
    return
  }
  const deadline = Date.now() + 3_000
  while (Date.now() < deadline) {
    if (!(await isDaemonHealthy(info))) return
    await new Promise((done) => setTimeout(done, 100))
  }
  writeDiagnosticLog(console.warn, 'desktop', 'stale_daemon_stop_timeout', { pid: info.pid })
}

function resolveDaemonEntryScript(): string {
  if (process.env['COWOO_DAEMON_ENTRY']) {
    return resolve(process.env['COWOO_DAEMON_ENTRY'])
  }
  if (app.isPackaged) {
    return join(process.resourcesPath, 'daemon', 'dist', 'index.js')
  }
  return resolve(__dirname, '../../../../packages/daemon/dist/index.js')
}

export class DaemonSupervisor {
  private spawnedChild: ChildProcess | null = null
  private currentInfo: DaemonRuntimeInfo | null = null
  private starting: Promise<DaemonRuntimeInfo> | null = null
  private windowsShutdown: Promise<WindowsDaemonShutdown> | null = null
  private windowsDaemonExitedUncleanly = false

  ensureRunning(): Promise<DaemonRuntimeInfo> {
    if (this.windowsShutdown) return Promise.reject(new Error('Cowoo is shutting down.'))
    return (this.starting ??= this.start().finally(() => {
      this.starting = null
    }))
  }

  private async start(): Promise<DaemonRuntimeInfo> {
    const cowooHome = resolveCowooHome()
    const runtimeFile = runtimeFilePath(cowooHome)
    const existing = readRuntimeInfo(runtimeFile)
    if (existing && (await isDaemonHealthy(existing))) {
      if (existing.appVersion === app.getVersion()) {
        this.currentInfo = existing
        writeDiagnosticLog(console.info, 'desktop', 'daemon_attached', { pid: existing.pid })
        return existing
      }
      // A daemon left behind by another app version serves stale routes; replace it.
      writeDiagnosticLog(console.warn, 'desktop', 'daemon_version_mismatch', {
        pid: existing.pid,
        daemon: existing.appVersion,
        app: app.getVersion()
      })
      await stopStaleDaemon(existing)
    } else if (existing) {
      writeDiagnosticLog(console.warn, 'desktop', 'daemon_health_check_failed', {
        pid: existing.pid
      })
    }

    const entryScript = resolveDaemonEntryScript()
    if (!existsSync(entryScript)) {
      throw new Error(
        `cowoo-daemon build output not found at ${entryScript}. Run "pnpm build" first.`
      )
    }

    // Launch cowoo-daemon as a pure Node process using Electron's bundled Node 24+ runtime.
    const child = spawn(process.execPath, [entryScript], {
      env: {
        ...process.env,
        ...(app.isPackaged && process.platform === 'darwin'
          ? await resolveMacDaemonEnvironment()
          : {}),
        ...(process.platform === 'win32' ? { COWOO_HOME: cowooHome } : {}),
        COWOO_DAEMON_RUNTIME_FILE: runtimeFile,
        COWOO_DAEMON_APP_VERSION: app.getVersion(),
        ELECTRON_RUN_AS_NODE: '1'
      },
      // The IPC channel lets the daemon exit when its desktop process dies.
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    })
    this.spawnedChild = child
    let spawnError: Error | undefined
    child.once('spawn', () =>
      writeDiagnosticLog(console.info, 'desktop', 'daemon_spawned', { pid: child.pid })
    )
    child.once('error', (error) => {
      spawnError = error
      writeDiagnosticLog(console.error, 'desktop', 'daemon_process_error', {
        code: diagnosticErrorCode(error)
      })
    })
    child.once('exit', (code, signal) => {
      if (process.platform === 'win32' && code !== 0) this.windowsDaemonExitedUncleanly = true
      if (this.spawnedChild === child && !this.windowsShutdown) {
        writeDiagnosticLog(console.warn, 'desktop', 'daemon_exited_unexpectedly', { code, signal })
      }
    })

    child.stdout?.on('data', (chunk: Buffer) => {
      process.stdout.write(chunk)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      process.stderr.write(chunk)
    })

    const deadline = Date.now() + DAEMON_START_TIMEOUT_MS
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError
      if (child.exitCode !== null || child.signalCode !== null) {
        if (process.platform === 'win32' && child.exitCode === WINDOWS_PRIVATE_DATA_EXIT_CODE) {
          throw new WindowsPrivateDataError()
        }
        throw new Error('cowoo-daemon exited before becoming healthy')
      }
      const candidate = readRuntimeInfo(runtimeFile)
      if (candidate && candidate.pid === child.pid && (await isDaemonHealthy(candidate))) {
        this.currentInfo = candidate
        writeDiagnosticLog(console.info, 'desktop', 'daemon_ready', { pid: candidate.pid })
        return candidate
      }
      await new Promise((r) => setTimeout(r, 150))
    }

    writeDiagnosticLog(console.warn, 'desktop', 'daemon_readiness_timeout', {
      timeoutMs: DAEMON_START_TIMEOUT_MS
    })
    throw new Error('Timed out waiting for cowoo-daemon to become healthy')
  }

  getConnectionInfo(): DaemonRuntimeInfo | null {
    return this.currentInfo
  }

  stopOwnedWindowsDaemon(): Promise<WindowsDaemonShutdown> {
    return (this.windowsShutdown ??= this.shutdownWindowsChild())
  }

  resumeAfterWindowsShutdown(): void {
    this.windowsShutdown = null
  }

  private async shutdownWindowsChild(): Promise<WindowsDaemonShutdown> {
    await this.starting?.catch(() => {})
    const child = this.spawnedChild
    const info = this.currentInfo
    if (info && child?.pid !== info.pid && (await isDaemonHealthy(info))) {
      return 'attached'
    }
    if (!child) return this.windowsDaemonExitedUncleanly ? 'forced' : 'stopped'
    const result = await stopWindowsDaemonChild(child)
    if (result === 'forced') this.windowsDaemonExitedUncleanly = true
    if (result === 'stopped' && child.exitCode === 0) this.windowsDaemonExitedUncleanly = false
    if (result !== 'running') {
      this.spawnedChild = null
      this.currentInfo = null
    }
    return result === 'stopped' && this.windowsDaemonExitedUncleanly ? 'forced' : result
  }

  stopOwnedDaemon(): void {
    if (this.spawnedChild && this.spawnedChild.exitCode === null) {
      this.spawnedChild.kill('SIGTERM')
      this.spawnedChild = null
    }
  }
}
