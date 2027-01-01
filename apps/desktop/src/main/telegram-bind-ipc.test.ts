import type { BrowserWindow } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import { registerTelegramBindIpc } from './telegram-bind-ipc.js'

const { handle, handlerName, openExternal } = vi.hoisted(() => ({
  handle: vi.fn(),
  handlerName: vi.fn(),
  openExternal: vi.fn()
}))
vi.mock('electron', () => ({
  app: { getApplicationNameForProtocol: handlerName },
  ipcMain: { handle },
  shell: { openExternal }
}))

const senderFrame = {}
const mainWindow = { webContents: { mainFrame: senderFrame } } as BrowserWindow
const project = { kind: 'project', id: 'abc-123', bot: '@ExampleWooBot' }

function register(win: BrowserWindow | null = mainWindow) {
  registerTelegramBindIpc(() => win)
  expect(handle.mock.lastCall?.[0]).toBe('cowoo:try-open-telegram-bind')
  return handle.mock.lastCall?.[1]
}

beforeEach(() => {
  vi.resetAllMocks()
  handlerName.mockReturnValue('Telegram')
  openExternal.mockResolvedValue(undefined)
})

it.each([
  ['project', 'cowoo://projects/abc-123', '/bind@ExampleWooBot project:abc-123'],
  ['thread', 'cowoo://threads/abc-123', '/bind@ExampleWooBot']
] as const)('opens only a native Telegram %s draft', async (kind, url, text) => {
  const open = register()
  await expect(open({ senderFrame }, { ...project, kind })).resolves.toBe(true)
  const native = `tg://msg_url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`
  expect(handlerName).toHaveBeenCalledExactlyOnceWith(native)
  expect(openExternal).toHaveBeenCalledExactlyOnceWith(native)
})

it('declines other senders, arbitrary deep links and injected commands', async () => {
  const open = register()
  await expect(open({ senderFrame: {} }, project)).resolves.toBe(false)
  await expect(register(null)({ senderFrame }, project)).resolves.toBe(false)
  for (const request of [
    null,
    'tg://resolve?domain=ExampleWooBot',
    { ...project, kind: 'resolve' },
    { ...project, id: 'abc\n/bind@AnotherBot' },
    { ...project, id: 'abc&text=other' },
    { ...project, id: ['abc'] },
    { ...project, bot: 'WooBot?start=other' },
    { ...project, bot: '@@WooBot' },
    { ...project, bot: 1 }
  ]) {
    await expect(open({ senderFrame }, request)).resolves.toBe(false)
  }
  expect(handlerName).not.toHaveBeenCalled()
  expect(openExternal).not.toHaveBeenCalled()
})

it('reports missing and failed protocol handlers for HTTPS fallback', async () => {
  const open = register()
  handlerName.mockReturnValueOnce('')
  await expect(open({ senderFrame }, project)).resolves.toBe(false)
  expect(openExternal).not.toHaveBeenCalled()
  openExternal.mockRejectedValueOnce(new Error('Cannot launch Telegram'))
  await expect(open({ senderFrame }, project)).resolves.toBe(false)
  expect(openExternal).toHaveBeenCalledOnce()
})
