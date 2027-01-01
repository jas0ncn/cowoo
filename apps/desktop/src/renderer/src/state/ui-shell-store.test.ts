import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('./sidebar-context', () => ({ currentSidebarKey: () => '' }))
vi.mock('@/i18n/renderer-i18n', () => ({ setRendererUiLanguage: vi.fn() }))

const saved = new Map<string, string>()

beforeEach(() => {
  saved.clear()
  vi.resetModules()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value)
  })
})

afterEach(() => vi.unstubAllGlobals())

it('restores the selected connector after navigating away and restarting the renderer', async () => {
  const { useUiShellStore } = await import('./ui-shell-store')
  const ui = useUiShellStore.getState()
  ui.openSettings('connectors')
  ui.selectConnectorChannel('telegram')
  ui.selectSettingsSection('browser')
  ui.selectSettingsSection('connectors')
  expect(useUiShellStore.getState()).toMatchObject({
    settingsSection: 'connectors',
    connectorChannel: 'telegram'
  })

  vi.resetModules()
  const { useUiShellStore: restarted } = await import('./ui-shell-store')
  expect(restarted.getState().connectorChannel).toBe('telegram')
})

it('clears the Telegram destination when a connector is selected manually', async () => {
  const { useUiShellStore } = await import('./ui-shell-store')
  const ui = useUiShellStore.getState()
  ui.selectConnectorChannel('weixin')
  ui.openTelegramSettings({ kind: 'project', projectId: 'project-a' })
  expect(useUiShellStore.getState()).toMatchObject({
    connectorChannel: 'weixin',
    telegramSettingsTarget: { kind: 'project', projectId: 'project-a' }
  })

  ui.selectConnectorChannel('feishu')
  expect(useUiShellStore.getState()).toMatchObject({
    connectorChannel: 'feishu',
    telegramSettingsTarget: null
  })
})

it('defaults to Feishu when the saved connector is unavailable', async () => {
  saved.set('cowoo.ui.connectorChannel', 'discord')

  const { useUiShellStore } = await import('./ui-shell-store')
  expect(useUiShellStore.getState().connectorChannel).toBe('feishu')
})
