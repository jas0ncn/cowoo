import {
  BrowserCommandRequestSchema,
  BrowserDevicePresetSchema,
  BrowserSettingsSchema,
  BrowserSitePermissionRuleSchema,
  BrowserViewBoundsSchema,
  ClearBrowserDataInputSchema
} from '@cowoo/shared'
import { dialog, ipcMain, shell } from 'electron'
import { checkMacFullDiskAccess } from '../macos-tcc/check-full-disk-access.js'
import { executeBrowserAgentCommand } from './browser-agent-executor.js'
import type { BrowserPolicyController } from './browser-policy-controller.js'
import type { BrowserViewManager } from './browser-view-manager.js'
import {
  defaultChromeUserDataDir,
  importChromeProfileCookies,
  listLocalChromeProfiles
} from './chrome-cookie-importer.js'

export function registerBrowserIpc(
  manager: BrowserViewManager,
  policy: BrowserPolicyController
): void {
  ipcMain.handle('cowoo:browser-ensure-tab', (_event, tabId: unknown, url: unknown) => {
    if (typeof tabId !== 'string' || !tabId || typeof url !== 'string') return null
    return manager.ensureTab(tabId, url)
  })

  ipcMain.handle('cowoo:browser-navigate', (_event, tabId: unknown, url: unknown) => {
    if (typeof tabId !== 'string' || !tabId || typeof url !== 'string') return null
    return manager.navigate(tabId, url)
  })

  ipcMain.handle('cowoo:browser-go-back', (_event, tabId: unknown) => {
    if (typeof tabId === 'string' && tabId) manager.goBack(tabId)
  })

  ipcMain.handle('cowoo:browser-go-forward', (_event, tabId: unknown) => {
    if (typeof tabId === 'string' && tabId) manager.goForward(tabId)
  })

  ipcMain.handle('cowoo:browser-reload', (_event, tabId: unknown) => {
    if (typeof tabId === 'string' && tabId) manager.reload(tabId)
  })

  ipcMain.handle('cowoo:browser-stop', (_event, tabId: unknown) => {
    if (typeof tabId === 'string' && tabId) manager.stop(tabId)
  })

  ipcMain.handle('cowoo:browser-close-tab', (_event, tabId: unknown) => {
    if (typeof tabId === 'string' && tabId) manager.closeTab(tabId)
  })

  ipcMain.handle('cowoo:browser-capture-snapshot', (_event, tabId: unknown) => {
    if (typeof tabId !== 'string' || !tabId) return null
    return manager.captureSnapshot(tabId)
  })

  ipcMain.handle(
    'cowoo:browser-find-in-page',
    (
      _event,
      tabId: unknown,
      text: unknown,
      options?: { forward?: boolean; findNext?: boolean }
    ) => {
      if (typeof tabId !== 'string' || !tabId || typeof text !== 'string') return
      manager.findInPage(tabId, text, options)
    }
  )

  ipcMain.handle('cowoo:browser-stop-find-in-page', (_event, tabId: unknown) => {
    if (typeof tabId === 'string' && tabId) manager.stopFindInPage(tabId)
  })

  ipcMain.handle('cowoo:browser-print', (_event, tabId: unknown) => {
    if (typeof tabId === 'string' && tabId) manager.print(tabId)
  })

  ipcMain.handle('cowoo:browser-set-zoom', (_event, tabId: unknown, factor: unknown) => {
    if (typeof tabId !== 'string' || !tabId || typeof factor !== 'number') return null
    return manager.setZoomFactor(tabId, factor)
  })

  ipcMain.handle('cowoo:browser-set-device-preset', (_event, tabId: unknown, preset: unknown) => {
    if (typeof tabId !== 'string' || !tabId) return
    const parsed = BrowserDevicePresetSchema.safeParse(preset)
    if (parsed.success) manager.setDevicePreset(tabId, parsed.data)
  })

  ipcMain.handle('cowoo:browser-start-element-picker', (_event, tabId: unknown) => {
    if (typeof tabId !== 'string' || !tabId) return null
    return manager.startElementPicker(tabId)
  })

  ipcMain.handle('cowoo:browser-stop-element-picker', (_event, tabId: unknown) => {
    if (typeof tabId === 'string' && tabId) manager.stopElementPicker(tabId)
  })

  ipcMain.handle('cowoo:browser-clear-data', async (_event, rawInput: unknown) => {
    const parsed = ClearBrowserDataInputSchema.safeParse(rawInput)
    if (!parsed.success) return
    await manager.clearBrowsingData(parsed.data)
  })

  ipcMain.handle('cowoo:browser-sync-policy', (_event, rawPayload: unknown) => {
    if (!rawPayload || typeof rawPayload !== 'object') return
    const payload = rawPayload as { settings?: unknown; rules?: unknown }
    const settings = BrowserSettingsSchema.safeParse(payload.settings)
    if (!settings.success || !Array.isArray(payload.rules)) return
    const rules = payload.rules
      .map((item) => BrowserSitePermissionRuleSchema.safeParse(item))
      .filter((res) => res.success)
      .map((res) => res.data)
    policy.syncPolicy(settings.data, rules)
  })

  ipcMain.handle('cowoo:browser-get-default-download-dir', () => policy.getDefaultDownloadDir())

  ipcMain.handle('cowoo:browser-pick-download-dir', () => policy.pickDownloadDir())

  ipcMain.handle('cowoo:browser-cancel-download', (_event, id: unknown) => {
    if (typeof id === 'string' && id) policy.cancelDownload(id)
  })

  ipcMain.handle('cowoo:browser-list-chrome-profiles', (_event, customDir: unknown) =>
    listLocalChromeProfiles(typeof customDir === 'string' ? customDir : undefined)
  )

  ipcMain.handle('cowoo:browser-pick-chrome-dir', async () => {
    const result = await dialog.showOpenDialog({
      defaultPath: defaultChromeUserDataDir(),
      properties: ['openDirectory', 'showHiddenFiles']
    })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle('cowoo:browser-open-mac-privacy-settings', async () => {
    if (process.platform === 'darwin') {
      await shell.openExternal(
        'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'
      )
    }
  })

  ipcMain.handle('cowoo:browser-check-mac-full-disk-access', checkMacFullDiskAccess)

  ipcMain.handle(
    'cowoo:browser-import-chrome-cookies',
    async (_event, profileId: unknown, customDir: unknown) => {
      if (typeof profileId !== 'string' || !profileId) {
        return { imported: 0, skipped: 0, error: 'Invalid Chrome profile ID.' }
      }
      return importChromeProfileCookies(
        profileId,
        manager.getSession(),
        typeof customDir === 'string' ? customDir : undefined
      )
    }
  )

  ipcMain.handle('cowoo:browser-execute-command', async (_event, rawCommand: unknown) => {
    const parsed = BrowserCommandRequestSchema.safeParse(rawCommand)
    if (!parsed.success) {
      return { ok: false, error: 'Invalid browser command payload.' }
    }
    return executeBrowserAgentCommand(manager, parsed.data)
  })

  ipcMain.handle(
    'cowoo:browser-sync-layout',
    (_event, payload: { activeTabId?: unknown; bounds?: unknown; occluded?: unknown }) => {
      const activeTabId =
        typeof payload?.activeTabId === 'string' && payload.activeTabId ? payload.activeTabId : null
      const parsedBounds = payload?.bounds
        ? BrowserViewBoundsSchema.safeParse(payload.bounds)
        : null
      manager.syncLayout({
        activeTabId,
        bounds: parsedBounds?.success ? parsedBounds.data : null,
        occluded: payload?.occluded === true
      })
    }
  )
}
