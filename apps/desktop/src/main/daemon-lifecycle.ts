import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  writeDiagnosticLog,
  DaemonRuntimeInfoSchema,
  diagnosticErrorCode,
  type DaemonRuntimeInfo
} from '@cowoo/shared'
import { app } from 'electron'
import { resolveMacDaemonEnvironment } from './mac-daemon-environment'

const DAEMON_START_TIMEOUT_MS = 10_000

export function windowsInstallDataDir(): string | undefined {
  if (process.platform === 'win32' && app.isPackaged) {
    return join(dirname(app.getPath('exe')), 'data')
  }
}

export function resolveCowooHome(): string {
  const installDataDir = windowsInstallDataDir()
  if (installDataDir) return installDataDir
  return resolve(process.env['COWOO_HOME'] ?? join(homedir(), '.cowoo'))
}

function readRuntimeInfo(filePath: string): DaemonRuntimeInfo | null {
  if (!existsSync(filePath)) {
    return null
  }
  try {
    const parsed = DaemonRuntimeInfoSchema.safeParse(JSON.parse(readFileSync(filePath, 'utf8')))
    return parsed.success ? parsed.data : null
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

  async ensureRunning(): Promise<DaemonRuntimeInfo> {
    const installDataDir = windowsInstallDataDir()
    const runtimeFile = join(resolveCowooHome(), app.isPackaged ? 'daemon.json' : 'daemon-dev.json')
    const existing = readRuntimeInfo(runtimeFile)
    if (existing && (await isDaemonHealthy(existing))) {
      this.currentInfo = existing
      writeDiagnosticLog(console.info, 'desktop', 'daemon_attached', { pid: existing.pid })
      return existing
    }
    if (existing)
      writeDiagnosticLog(console.warn, 'desktop', 'daemon_health_check_failed', {
        pid: existing.pid
      })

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
        ...(installDataDir ? { COWOO_HOME: installDataDir } : {}),
        COWOO_DAEMON_RUNTIME_FILE: runtimeFile,
        ELECTRON_RUN_AS_NODE: '1'
      },
      stdio: ['ignore', 'pipe', 'pipe']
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
      if (this.spawnedChild === child) {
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

  stopOwnedDaemon(): void {
    if (this.spawnedChild && this.spawnedChild.exitCode === null) {
      this.spawnedChild.kill('SIGTERM')
      this.spawnedChild = null
    }
  }
}
