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

export class StayAwakeController {
  private blockerId: number | null = null
  private startedAt: number | null = null
  private detachPowerMonitor: (() => void) | null = null

  constructor(
    private readonly blocker: StayAwakeBlockerAdapter,
    private readonly now: () => number = () => Date.now()
  ) {}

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
    if (enabled) {
      if (this.blockerId !== null && this.blocker.isStarted(this.blockerId)) {
        return { enabled: true, startedAt: this.startedAt }
      }
      this.blockerId = this.blocker.start('prevent-app-suspension')
      this.startedAt = this.now()
      return { enabled: true, startedAt: this.startedAt }
    }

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
    this.setEnabled(false)
    this.detachPowerMonitor?.()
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
