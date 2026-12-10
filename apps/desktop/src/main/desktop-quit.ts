import { diagnosticErrorCode, writeDiagnosticLog } from '@cowoo/shared'
import { app, BrowserWindow, dialog, type Event } from 'electron'
import type { DaemonSupervisor } from './daemon-lifecycle.js'
import { translateMain } from './i18n/main-i18n.js'

function windowsDaemonShutdownMessage(): string {
  return translateMain(
    'updates.windowsDaemonRunning',
    'Cowoo could not shut down its background service cleanly. Close any other Cowoo windows and try again.'
  )
}

export function createDesktopQuitHandler(
  supervisor: DaemonSupervisor,
  installOnQuit: () => Promise<void>,
  createMainWindow: () => void
) {
  let windowsQuitStarted = false
  let windowsQuitReady = false

  async function finishWindowsQuit(): Promise<void> {
    try {
      const outcome = await supervisor.stopOwnedWindowsDaemon()
      if (outcome === 'running') throw new Error(windowsDaemonShutdownMessage())
      if (outcome === 'stopped') await installOnQuit()
      windowsQuitReady = true
      app.quit()
    } catch (error) {
      supervisor.resumeAfterWindowsShutdown()
      writeDiagnosticLog(console.warn, 'desktop', 'daemon_shutdown_failed', {
        code: diagnosticErrorCode(error)
      })
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
      dialog.showErrorBox(translateMain('app.name', 'Cowoo'), windowsDaemonShutdownMessage())
    } finally {
      windowsQuitStarted = false
    }
  }

  return {
    waitForWindowsQuit(event: Event): boolean {
      if (process.platform !== 'win32' || windowsQuitReady) return false
      event.preventDefault()
      if (!windowsQuitStarted) {
        windowsQuitStarted = true
        void finishWindowsQuit()
      }
      return true
    },
    beforeInstall() {
      if (process.platform !== 'win32') {
        supervisor.stopOwnedDaemon()
        return
      }
      return supervisor.stopOwnedWindowsDaemon().then((outcome) => {
        if (outcome !== 'stopped') throw new Error(windowsDaemonShutdownMessage())
      })
    },
    onInstallFailure() {
      if (process.platform === 'win32' && !windowsQuitStarted)
        supervisor.resumeAfterWindowsShutdown()
    }
  }
}
