import { app, ipcMain, shell, type BrowserWindow } from 'electron'
import { telegramBindLinks, type TelegramBindRequest } from '../shared/telegram-bind.js'

export function registerTelegramBindIpc(getMainWindow: () => BrowserWindow | null): void {
  ipcMain.handle('cowoo:try-open-telegram-bind', async (event, request: TelegramBindRequest) => {
    const win = getMainWindow()
    if (!win || event.senderFrame !== win.webContents.mainFrame) return false
    const links = telegramBindLinks(request)
    if (!links) return false
    try {
      if (!app.getApplicationNameForProtocol(links.native)) return false
      await shell.openExternal(links.native)
      return true
    } catch {
      return false
    }
  })
}
