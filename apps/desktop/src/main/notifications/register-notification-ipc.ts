import { DesktopNotificationPayloadSchema, type NotificationPermissionStatus } from '@cowoo/shared'
import { BrowserWindow, ipcMain, Notification, systemPreferences } from 'electron'

type WindowGetter = () => BrowserWindow | null

interface NotificationSettingsReader {
  readonly getNotificationSettings?: () => { readonly authorizationStatus?: string }
}

export function registerNotificationIpc(getMainWindow: WindowGetter): void {
  ipcMain.handle('cowoo:show-notification', (event, rawPayload: unknown) => {
    const win = getMainWindow()
    if (!win || win.isDestroyed()) return
    if (event.senderFrame !== win.webContents.mainFrame) return
    if (!Notification.isSupported()) return

    const parsed = DesktopNotificationPayloadSchema.safeParse(rawPayload)
    if (!parsed.success) return

    const { title, body, sound, projectId, threadId, automationId } = parsed.data
    const notification = new Notification({ title, body, silent: !sound })

    notification.on('click', () => {
      const target = getMainWindow()
      if (!target || target.isDestroyed()) return
      if (target.isMinimized()) target.restore()
      target.show()
      target.focus()
      target.webContents.send('cowoo:notification-clicked', {
        projectId,
        threadId,
        automationId
      })
    })

    notification.show()
  })

  ipcMain.handle('cowoo:get-notification-permission', () => readPermissionStatus())
  ipcMain.handle('cowoo:request-notification-permission', async (event) => {
    const win = getMainWindow()
    if (win && !win.isDestroyed() && event.senderFrame === win.webContents.mainFrame) {
      await promptForPermission()
    }
    return readPermissionStatus()
  })
}

function readPermissionStatus(): NotificationPermissionStatus {
  if (!Notification.isSupported()) return 'unsupported'

  const preferences = systemPreferences as unknown as NotificationSettingsReader
  if (typeof preferences.getNotificationSettings === 'function') {
    try {
      const status = preferences.getNotificationSettings().authorizationStatus
      switch (status) {
        case 'authorized':
        case 'provisional':
        case 'ephemeral':
          return 'granted'
        case 'denied':
          return 'denied'
        case 'not-determined':
          return 'undetermined'
        default:
          break
      }
    } catch {
      /* Fall through to the supported default when the platform omits the API. */
    }
  }

  return 'granted'
}

async function promptForPermission(): Promise<void> {
  if (!Notification.isSupported()) return
  // Presenting a notification is the only way to trigger the OS permission prompt.
  const prompt = new Notification({
    title: 'Cowoo',
    body: 'Notifications are enabled.',
    silent: true
  })
  prompt.show()
  await new Promise((resolve) => setTimeout(resolve, 400))
}
