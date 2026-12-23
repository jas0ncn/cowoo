import { app, nativeImage, screen, shell, type IpcMainEvent } from 'electron'
import { join } from 'node:path'
import type { ScreenSnapPermissions, TccGuideState, TccPermissionKind } from '@cowoo/shared'
import { createAuxiliaryWindow } from '../screen-snap/auxiliary-window.js'
import { resolveMacAppBundlePath } from './mac-app-bundle-path.js'
import { checkMacFullDiskAccess } from './check-full-disk-access.js'

const privacyPages = {
  accessibility: 'Privacy_Accessibility',
  'screen-capture': 'Privacy_ScreenCapture',
  'full-disk-access': 'Privacy_AllFiles'
} satisfies Record<TccPermissionKind, string>

export class TccPermissionGuide {
  private entry?: ReturnType<typeof createAuxiliaryWindow>
  private state: TccGuideState | null = null
  private timer?: NodeJS.Timeout
  private autoResume?: NodeJS.Timeout
  private readonly icon = nativeImage
    .createFromPath(join(app.getAppPath(), 'resources/icons/cowoo-mac.png'))
    .resize({ width: 64, height: 64 })
  private resume?: () => void
  private revision = 0
  private readonly bundle = resolveMacAppBundlePath(app.getPath('exe'), app.isPackaged)

  constructor(private readonly permissions: () => ScreenSnapPermissions) {}

  get window() {
    return this.entry?.win
  }
  getState() {
    return this.state
  }

  async open(kind: TccPermissionKind, resume?: () => void) {
    if (process.platform !== 'darwin') return
    if (!this.bundle) return this.openSettings(kind)
    this.close(false)
    const revision = this.revision
    const { displayName } = this.bundle
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    this.resume = resume
    const entry = createAuxiliaryWindow('tcc-guide', {
      x: area.x + area.width - 364,
      y: area.y + 32,
      width: 340,
      height: 416
    })
    this.entry = entry
    entry.win.setAlwaysOnTop(true, 'floating')
    const permissions = this.permissions()
    this.state = {
      kind,
      appName: displayName,
      appIcon: this.icon.isEmpty() ? null : this.icon.toDataURL(),
      granted: false,
      restart: false,
      canRelaunch: app.isPackaged,
      canContinue: Boolean(resume),
      canCapture: permissions.screenRecording && !permissions.screenRecordingRequiresRestart
    }
    entry.win.on('focus', () => this.poll())
    entry.win.on('close', (event) => {
      event.preventDefault()
      this.close(true)
    })
    this.openSettings(kind)
    await entry.loaded
    if (revision !== this.revision || entry.win.isDestroyed()) return
    entry.win.showInactive()
    this.poll()
    this.timer = setInterval(() => this.poll(), 750)
  }

  private openSettings(kind: TccPermissionKind) {
    void shell
      .openExternal('x-apple.systempreferences:com.apple.preference.security?' + privacyPages[kind])
      .catch(() => {})
  }

  private publish() {
    if (this.window && !this.window.isDestroyed()) {
      this.window.webContents.send('cowoo:tcc-guide-state', this.state)
    }
  }

  private poll() {
    if (!this.state) return
    const permissions = this.permissions()
    const { kind, granted: previous } = this.state
    const granted =
      kind === 'accessibility'
        ? permissions.accessibility
        : kind === 'screen-capture'
          ? permissions.screenRecording
          : checkMacFullDiskAccess()
    const restart =
      granted &&
      (kind === 'full-disk-access' ||
        (kind === 'screen-capture' && permissions.screenRecordingRequiresRestart))
    const canCapture = permissions.screenRecording && !permissions.screenRecordingRequiresRestart
    this.state = { ...this.state, granted, restart, canCapture }
    this.publish()
    if (!previous && granted && this.resume && !restart) {
      clearTimeout(this.autoResume)
      this.autoResume = setTimeout(() => this.close(true), 1200)
    }
    if (!granted) clearTimeout(this.autoResume)
  }

  drag(event: IpcMainEvent) {
    if (this.bundle && !this.icon.isEmpty()) {
      event.sender.startDrag({ file: this.bundle.bundlePath, icon: this.icon })
    }
  }

  revealWindow() {
    const entry = this.entry
    if (!entry || entry.win.isDestroyed()) return false
    void entry.loaded.then(() => {
      if (this.entry !== entry || entry.win.isDestroyed()) return
      entry.win.setAlwaysOnTop(true, 'floating')
      entry.win.show()
      entry.win.moveTop()
      entry.win.focus()
    })
    return true
  }

  revealAppInFinder() {
    if (this.bundle) shell.showItemInFolder(this.bundle.bundlePath)
  }

  restart() {
    if (!app.isPackaged) return
    this.poll()
    if (this.state?.restart) {
      app.relaunch()
      app.quit()
    }
  }

  close(resume: boolean) {
    ++this.revision
    clearInterval(this.timer)
    clearTimeout(this.autoResume)
    const callback = this.resume
    this.resume = undefined
    const win = this.window
    this.entry = undefined
    this.state = null
    if (win && !win.isDestroyed()) win.destroy()
    if (resume) callback?.()
  }
}
