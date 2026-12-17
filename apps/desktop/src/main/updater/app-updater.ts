import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  writeDiagnosticLog,
  createInitialAppUpdateState,
  diagnosticErrorCode,
  type AppUpdateState
} from '@cowoo/shared'
import { app } from 'electron'
import electronUpdater, { type UpdateDownloadedEvent, type UpdateInfo } from 'electron-updater'
import { configureUpdateFeed } from './update-feed-provider.js'
import { configureWindowsUpdater, type WindowsUpdateVerifier } from './windows-update-signature.js'

const { autoUpdater } = electronUpdater

const INITIAL_CHECK_DELAY_MS = 10_000
const PERIODIC_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000
const PROGRESS_EMIT_INTERVAL_MS = 250

function normalizeReleaseNotes(raw: UpdateInfo['releaseNotes']): string | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    return trimmed || null
  }
  if (Array.isArray(raw)) {
    const joined = raw
      .map((item) => (typeof item.note === 'string' ? item.note.trim() : ''))
      .filter(Boolean)
      .join('\n\n')
    return joined || null
  }
  return null
}

export interface AppUpdaterOptions {
  readonly settingsFile: string
  readonly onStateChange: (state: AppUpdateState) => void
  readonly onBeforeInstall: () => void | Promise<void>
  readonly onInstallFailure?: () => void
}

export class AppUpdaterController {
  private state: AppUpdateState
  private initialTimer: ReturnType<typeof setTimeout> | null = null
  private intervalTimer: ReturnType<typeof setInterval> | null = null
  private lastProgressEmitAt = 0
  private initialized = false
  private interactiveCheck = false
  private readonly updateSupported: boolean
  private readonly verifyWindowsUpdate: WindowsUpdateVerifier | null
  private installRequested = false
  private installation: Promise<void> | null = null

  constructor(private readonly options: AppUpdaterOptions) {
    if (app.isPackaged) configureUpdateFeed(autoUpdater)
    const verifier = app.isPackaged && configureWindowsUpdater(autoUpdater)
    this.updateSupported = verifier !== false
    this.verifyWindowsUpdate = verifier || null
    this.state = {
      ...createInitialAppUpdateState(app.getVersion()),
      phase: this.updateSupported ? 'idle' : 'unsupported'
    }
    try {
      const saved: unknown = JSON.parse(readFileSync(options.settingsFile, 'utf8'))?.autoUpdate
      if (typeof saved === 'boolean') this.state.autoUpdate = saved
    } catch {
      // Use the default when no preference can be read.
    }
  }

  getState(): AppUpdateState {
    return this.state
  }

  private updateState(patch: Partial<AppUpdateState>): void {
    this.state = { ...this.state, ...patch }
    this.options.onStateChange(this.state)
  }

  private reportFailure(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    if (this.state.phase === 'error' && this.state.errorMessage === message) return
    writeDiagnosticLog(console.warn, 'updater', 'update_failed', {
      phase: this.state.phase,
      code: diagnosticErrorCode(error)
    })
    this.updateState({
      phase: 'error',
      showUpdatePrompt: false,
      downloadPercent: null,
      errorMessage: message || 'Update check failed.',
      lastCheckedAt: Date.now()
    })
  }

  start(): void {
    if (!this.updateSupported || this.initialized) {
      return
    }
    this.initialized = true

    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      writeDiagnosticLog(console.info, 'updater', 'update_available', {
        automatic: this.state.autoUpdate
      })
      this.updateState({
        phase: 'available',
        showUpdatePrompt: !this.state.autoUpdate && this.interactiveCheck,
        availableVersion: info.version,
        releaseName: info.releaseName ?? null,
        releaseNotes: normalizeReleaseNotes(info.releaseNotes),
        downloadPercent: 0,
        errorMessage: null,
        lastCheckedAt: Date.now()
      })
    })

    autoUpdater.on('update-not-available', () => {
      this.updateState({
        phase: 'up_to_date',
        showUpdatePrompt: false,
        availableVersion: null,
        releaseName: null,
        releaseNotes: null,
        downloadPercent: null,
        errorMessage: null,
        lastCheckedAt: Date.now()
      })
    })

    autoUpdater.on('download-progress', (progress) => {
      const now = Date.now()
      const percent = Math.max(0, Math.min(100, Math.round(progress.percent)))
      if (percent < 100 && now - this.lastProgressEmitAt < PROGRESS_EMIT_INTERVAL_MS) {
        return
      }
      this.lastProgressEmitAt = now
      this.updateState({
        phase: 'downloading',
        downloadPercent: percent
      })
    })

    autoUpdater.on('update-downloaded', (info: UpdateDownloadedEvent) => {
      void this.recordDownload(info).catch((error) => this.reportFailure(error))
    })

    autoUpdater.on('error', (error: Error) => this.handleUpdateFailure(error))

    this.initialTimer = setTimeout(() => {
      void this.checkForUpdates()
    }, INITIAL_CHECK_DELAY_MS)
    this.initialTimer.unref()

    this.intervalTimer = setInterval(() => {
      void this.checkForUpdates()
    }, PERIODIC_CHECK_INTERVAL_MS)
    this.intervalTimer.unref()
  }

  private async recordDownload(info: UpdateDownloadedEvent): Promise<void> {
    if (this.verifyWindowsUpdate) {
      // electron-updater can reuse the cached installer without calling its signature hook.
      const error = await this.verifyWindowsUpdate(info.downloadedFile)
      if (error) throw new Error(error)
    }
    writeDiagnosticLog(console.info, 'updater', 'download_ready', {
      installOnQuit: this.state.autoUpdate
    })
    this.updateState({
      phase: 'downloaded',
      availableVersion: info.version,
      releaseName: info.releaseName ?? this.state.releaseName,
      releaseNotes: normalizeReleaseNotes(info.releaseNotes) ?? this.state.releaseNotes,
      downloadPercent: 100,
      errorMessage: null,
      lastCheckedAt: Date.now()
    })
  }

  stop(): void {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer)
      this.initialTimer = null
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer)
      this.intervalTimer = null
    }
  }

  setAutoUpdate(enabled: boolean): void {
    if (enabled === this.state.autoUpdate) return
    const { settingsFile } = this.options
    const temporary = `${settingsFile}.${process.pid}.tmp`
    mkdirSync(dirname(settingsFile), { recursive: true })
    writeFileSync(temporary, JSON.stringify({ autoUpdate: enabled }), { mode: 0o600 })
    renameSync(temporary, settingsFile)
    if (
      !this.verifyWindowsUpdate &&
      (this.state.phase === 'downloading' || this.state.phase === 'downloaded')
    ) {
      autoUpdater.autoInstallOnAppQuit = enabled
    }
    this.updateState({ autoUpdate: enabled, ...(enabled && { showUpdatePrompt: false }) })
    if (enabled) void this.downloadUpdate()
  }

  dismissUpdatePrompt(): void {
    if (this.state.showUpdatePrompt) this.updateState({ showUpdatePrompt: false })
  }

  async checkForUpdates(interactive = false): Promise<AppUpdateState> {
    if (!this.updateSupported) {
      this.updateState({
        phase: 'unsupported',
        lastCheckedAt: Date.now()
      })
      return this.state
    }
    if (this.state.phase === 'checking') {
      this.interactiveCheck ||= interactive
      return this.state
    }
    if (this.state.phase === 'downloading' || this.state.phase === 'downloaded') return this.state
    if (this.state.phase === 'available' && interactive && !this.state.autoUpdate) {
      this.updateState({ showUpdatePrompt: true })
      return this.state
    }
    if (this.state.showUpdatePrompt) return this.state

    this.interactiveCheck = interactive
    this.updateState({ phase: 'checking', errorMessage: null })
    try {
      const result = await autoUpdater.checkForUpdates()
      if (!result && this.getState().phase === 'checking') this.updateState({ phase: 'idle' })
      if (this.state.autoUpdate) void this.downloadUpdate()
    } catch (error) {
      this.reportFailure(error)
    } finally {
      this.interactiveCheck = false
    }
    return this.state
  }

  async downloadUpdate(): Promise<void> {
    if (
      this.state.phase !== 'available' ||
      (!this.state.autoUpdate && !this.state.showUpdatePrompt)
    )
      return
    autoUpdater.autoInstallOnAppQuit = !this.verifyWindowsUpdate && this.state.autoUpdate
    this.updateState({ phase: 'downloading', showUpdatePrompt: false })
    try {
      await autoUpdater.downloadUpdate()
    } catch (error) {
      this.reportFailure(error)
    }
  }

  quitAndInstall(): Promise<void> {
    return this.installDownloadedUpdate(true)
  }

  installOnQuit(): Promise<void> {
    if (this.installation) return this.installation
    if (this.verifyWindowsUpdate && this.state.autoUpdate)
      return this.installDownloadedUpdate(false)
    return Promise.resolve()
  }

  private installDownloadedUpdate(restart: boolean): Promise<void> {
    if (this.installation) return this.installation
    if (!this.updateSupported || this.state.phase !== 'downloaded' || this.installRequested) {
      return Promise.resolve()
    }
    this.installRequested = true
    const install = async () => {
      const beforeInstall = this.options.onBeforeInstall()
      if (beforeInstall) await beforeInstall
      if (!this.installRequested) return
      writeDiagnosticLog(console.info, 'updater', 'restart_to_install')
      autoUpdater.quitAndInstall(!restart, restart)
    }
    this.installation = install()
      .catch((error) => this.handleUpdateFailure(error))
      .finally(() => {
        this.installation = null
      })
    return this.installation
  }

  private handleUpdateFailure(error: unknown): void {
    if (this.installRequested) {
      this.installRequested = false
      this.options.onInstallFailure?.()
    }
    this.reportFailure(error)
  }
}
