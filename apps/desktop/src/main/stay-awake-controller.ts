import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { ipcMain, type BrowserWindow } from 'electron'

export interface StayAwakeState {
  readonly enabled: boolean
  readonly startedAt: number | null
}

export interface StayAwakeBlockerAdapter {
  start(type: 'prevent-app-suspension'): number
  stop(id: number): void
  isStarted(id: number): boolean
}

export interface StayAwakePowerMonitorAdapter {
  on(event: 'resume', listener: () => void): unknown
  off(event: 'resume', listener: () => void): unknown
}

export interface StayAwakeControllerOptions {
  readonly settingsFile?: string
  readonly now?: () => number
}

function readPersistedEnabled(settingsFile: string | undefined): boolean {
  if (!settingsFile) return false
  try {
    const parsed: unknown = JSON.parse(readFileSync(settingsFile, 'utf8'))
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      'enabled' in parsed &&
      (parsed as { enabled?: unknown }).enabled === true
    )
  } catch {
    return false
  }
}

function writePersistedEnabled(settingsFile: string | undefined, enabled: boolean): void {
  if (!settingsFile) return
  try {
    const temporary = `${settingsFile}.${process.pid}.tmp`
    mkdirSync(dirname(settingsFile), { recursive: true })
    writeFileSync(temporary, JSON.stringify({ enabled }), { mode: 0o600 })
    renameSync(temporary, settingsFile)
  } catch {
    // Persistence failure should not block toggling the in-memory power blocker.
  }
}

export class StayAwakeController {
  private readonly settingsFile: string | undefined
  private readonly now: () => number
  private blockerId: number | null = null
  private startedAt: number | null = null
  private detachPowerMonitor: (() => void) | null = null

  constructor(
    private readonly blocker: StayAwakeBlockerAdapter,
    optionsOrNow?: StayAwakeControllerOptions | (() => number)
  ) {
    if (typeof optionsOrNow === 'function') {
      this.settingsFile = undefined
      this.now = optionsOrNow
    } else {
      this.settingsFile = optionsOrNow?.settingsFile
      this.now = optionsOrNow?.now ?? (() => Date.now())
    }

    if (readPersistedEnabled(this.settingsFile)) {
      this.acquireBlocker()
    }
  }

  getState(): StayAwakeState {
    if (this.blockerId !== null && !this.blocker.isStarted(this.blockerId)) {
      this.blockerId = null
      this.startedAt = null
    }
    return {
      enabled: this.blockerId !== null,
      startedAt: this.startedAt
    }
  }

  setEnabled(enabled: boolean): StayAwakeState {
    writePersistedEnabled(this.settingsFile, enabled)
    if (enabled) {
      return this.acquireBlocker()
    }
    return this.releaseBlocker()
  }

  attachPowerMonitor(monitor: StayAwakePowerMonitorAdapter, onResume: () => void): () => void {
    this.detachPowerMonitor?.()
    const listener = () => onResume()
    monitor.on('resume', listener)
    const detach = () => {
      monitor.off('resume', listener)
      if (this.detachPowerMonitor === detach) {
        this.detachPowerMonitor = null
      }
    }
    this.detachPowerMonitor = detach
    return detach
  }

  dispose(): void {
    // Release the OS power assertion on quit without overwriting persisted user preference.
    this.releaseBlocker()
    this.detachPowerMonitor?.()
  }

  private acquireBlocker(): StayAwakeState {
    if (this.blockerId !== null && this.blocker.isStarted(this.blockerId)) {
      return { enabled: true, startedAt: this.startedAt }
    }
    this.blockerId = this.blocker.start('prevent-app-suspension')
    this.startedAt = this.now()
    return { enabled: true, startedAt: this.startedAt }
  }

  private releaseBlocker(): StayAwakeState {
    if (this.blockerId !== null) {
      const id = this.blockerId
      this.blockerId = null
      this.startedAt = null
      if (this.blocker.isStarted(id)) {
        this.blocker.stop(id)
      }
    } else {
      this.startedAt = null
    }
    return { enabled: false, startedAt: null }
  }
}

export function registerStayAwakeIpc(
  controller: StayAwakeController,
  getMainWindow: () => BrowserWindow | null
): void {
  const isMainFrameSender = (senderFrame: Electron.WebFrameMain | null): boolean => {
    const win = getMainWindow()
    if (!win || win.isDestroyed()) return true
    return senderFrame === win.webContents.mainFrame
  }

  ipcMain.handle('cowoo:get-stay-awake', (event) => {
    if (!isMainFrameSender(event.senderFrame)) {
      return { enabled: false, startedAt: null } satisfies StayAwakeState
    }
    return controller.getState()
  })

  ipcMain.handle('cowoo:set-stay-awake', (event, enabled: unknown) => {
    if (!isMainFrameSender(event.senderFrame) || typeof enabled !== 'boolean') {
      throw new Error('Invalid stay-awake request')
    }
    return controller.setEnabled(enabled)
  })
}
