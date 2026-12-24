import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import type { ReleaseNotesController } from './release-notes-controller.js'

export function registerReleaseNotesIpc(
  controller: ReleaseNotesController,
  getMainWindow: () => BrowserWindow | null
): void {
  const isMainWindowSender = (event: IpcMainInvokeEvent): boolean => {
    const mainWindow = getMainWindow()
    return Boolean(
      mainWindow &&
      !mainWindow.isDestroyed() &&
      event.senderFrame === mainWindow.webContents.mainFrame
    )
  }

  ipcMain.handle('cowoo:get-release-notes-state', (event) => {
    if (!isMainWindowSender(event)) return { current: null, pending: null }
    return controller.getReleaseNotesState()
  })

  ipcMain.handle('cowoo:mark-release-notes-ready', (event) => {
    if (isMainWindowSender(event)) controller.markMainWindowReady()
  })

  ipcMain.handle('cowoo:mark-release-notes-shown', (event) => {
    if (!isMainWindowSender(event)) return false
    return controller.markReleaseNotesShown()
  })

  ipcMain.handle('cowoo:skip-release-notes', (event) => {
    if (isMainWindowSender(event)) controller.skipPendingReleaseNotes()
  })
}
