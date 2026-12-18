import { app, globalShortcut, Notification } from 'electron'
import type { ScreenSnapSettings, ScreenSnapShortcutStatus } from '@cowoo/shared'
import { isScreenSnapAccelerator } from '../../shared/screen-snap-accelerator.js'
import { translateMain } from '../i18n/main-i18n.js'

type Failure = Extract<ScreenSnapShortcutStatus, 'invalid' | 'conflict'>

export class ScreenSnapShortcut {
  private registered?: string
  private warned = new Set<string>()
  private recording = false
  private status: ScreenSnapShortcutStatus = 'disabled'

  constructor(private readonly trigger: () => void) {}

  getStatus() {
    return this.status
  }

  private reserve(key: string): Failure | undefined {
    if (!isScreenSnapAccelerator(key)) return 'invalid'
    try {
      if (!globalShortcut.register(key, this.trigger)) return 'conflict'
    } catch {
      return 'invalid'
    }
  }

  apply(settings: ScreenSnapSettings) {
    this.release()
    if (!settings.enabled || this.recording || process.platform !== 'darwin') return
    const failure = this.reserve(settings.shortcut)
    if (!failure) {
      this.registered = settings.shortcut
      this.status = 'registered'
      return
    }
    this.status = failure
  }

  notifyConflict(settings: ScreenSnapSettings, onConflictClick: () => void) {
    if (
      this.status === 'conflict' &&
      !this.warned.has(settings.shortcut) &&
      Notification.isSupported()
    ) {
      this.warned.add(settings.shortcut)
      const notification = new Notification({
        title: app.getName(),
        body: translateMain(
          'screenSnap.conflict',
          'This shortcut is in use. Choose another shortcut in Settings.'
        )
      })
      notification.once('click', onConflictClick)
      notification.show()
    }
  }

  save(
    current: ScreenSnapSettings,
    next: ScreenSnapSettings,
    persist: () => void
  ): Failure | undefined {
    if (next.enabled === current.enabled && next.shortcut === current.shortcut) {
      persist()
      if (this.status === 'conflict') this.apply(next)
      return
    }
    const key = next.enabled && process.platform === 'darwin' ? next.shortcut : undefined
    if (key && key !== this.registered) {
      const failure = this.reserve(key)
      if (failure) {
        // Keep the recorder accessible if the saved key was taken while disabled.
        if (current.enabled || current.shortcut !== next.shortcut) return failure
        persist()
        this.status = failure
        return
      }
    }
    try {
      persist()
    } catch (error) {
      if (key && key !== this.registered) globalShortcut.unregister(key)
      throw error
    }
    if (key !== this.registered) this.release()
    this.recording = false
    this.registered = key
    this.status = key ? 'registered' : 'disabled'
  }

  record(active: boolean, settings: ScreenSnapSettings) {
    if (this.recording === active) return
    this.recording = active
    this.apply(settings)
  }

  private release() {
    if (this.registered) globalShortcut.unregister(this.registered)
    this.registered = undefined
    this.status = 'disabled'
  }

  dispose() {
    this.recording = false
    this.release()
  }
}
