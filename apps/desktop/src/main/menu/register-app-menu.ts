import { Menu, app, type MenuItemConstructorOptions } from 'electron'
import { translateMain } from '../i18n/main-i18n.js'

export interface AppMenuHandlers {
  onOpenAbout(): void
  onOpenSettings(): void
  onToggleSidebar(): void
  onCloseActiveTab(): void
  onCheckForUpdates(): void
}

export function registerAppMenu(handlers: AppMenuHandlers): void {
  const isMac = process.platform === 'darwin'

  const appSubmenu: MenuItemConstructorOptions[] = [
    {
      label: translateMain('menu.about', 'About Cowoo'),
      click: () => handlers.onOpenAbout()
    },
    {
      label: translateMain('menu.checkForUpdates', 'Check for Updates...'),
      click: () => handlers.onCheckForUpdates()
    },
    { type: 'separator' },
    {
      label: translateMain('menu.settings', 'Settings...'),
      accelerator: 'CmdOrCtrl+,',
      click: () => handlers.onOpenSettings()
    },
    { type: 'separator' },
    { role: 'services', label: translateMain('menu.services', 'Services') },
    { type: 'separator' },
    { role: 'hide', label: translateMain('menu.hide', 'Hide Cowoo') },
    { role: 'hideOthers', label: translateMain('menu.hideOthers', 'Hide Others') },
    { role: 'unhide', label: translateMain('menu.unhide', 'Show All') },
    { type: 'separator' },
    { role: 'quit', label: translateMain('menu.quit', 'Quit Cowoo') }
  ]

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.getName(),
            submenu: appSubmenu
          }
        ]
      : [
          {
            label: translateMain('menu.file', 'File'),
            submenu: [
              {
                label: translateMain('menu.settings', 'Settings...'),
                accelerator: 'CmdOrCtrl+,',
                click: () => handlers.onOpenSettings()
              },
              {
                label: translateMain('menu.checkForUpdates', 'Check for Updates...'),
                click: () => handlers.onCheckForUpdates()
              },
              { type: 'separator' as const },
              { role: 'quit' as const, label: translateMain('menu.quit', 'Quit Cowoo') }
            ]
          }
        ]),
    {
      label: translateMain('menu.edit', 'Edit'),
      submenu: [
        { role: 'undo', label: translateMain('menu.undo', 'Undo') },
        { role: 'redo', label: translateMain('menu.redo', 'Redo') },
        { type: 'separator' },
        { role: 'cut', label: translateMain('menu.cut', 'Cut') },
        { role: 'copy', label: translateMain('menu.copy', 'Copy') },
        { role: 'paste', label: translateMain('menu.paste', 'Paste') },
        { role: 'selectAll', label: translateMain('menu.selectAll', 'Select All') }
      ]
    },
    {
      label: translateMain('menu.view', 'View'),
      submenu: [
        {
          label: translateMain('menu.toggleSidebar', 'Toggle Sidebar'),
          accelerator: 'CmdOrCtrl+B',
          click: () => handlers.onToggleSidebar()
        },
        { type: 'separator' as const },
        ...(app.isPackaged
          ? []
          : [{ role: 'reload' as const, label: translateMain('menu.reload', 'Reload') }]),
        {
          role: 'forceReload' as const,
          label: translateMain('menu.forceReload', 'Force Reload')
        },
        ...(app.isPackaged
          ? []
          : [
              {
                role: 'toggleDevTools' as const,
                label: translateMain('menu.toggleDevTools', 'Toggle Developer Tools')
              }
            ])
      ]
    },
    {
      label: translateMain('menu.window', 'Window'),
      submenu: [
        {
          label: translateMain('menu.closeTab', 'Close Tab'),
          accelerator: 'CmdOrCtrl+W',
          click: () => handlers.onCloseActiveTab()
        },
        { type: 'separator' },
        { role: 'minimize', label: translateMain('menu.minimize', 'Minimize') },
        { role: 'zoom', label: translateMain('menu.zoom', 'Zoom') },
        ...(isMac
          ? [
              { type: 'separator' as const },
              { role: 'front' as const, label: translateMain('menu.front', 'Bring All to Front') }
            ]
          : [])
      ]
    }
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
