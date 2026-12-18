import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_SCREEN_SNAP_SHORTCUT, ScreenSnapSettingsSchema } from '@cowoo/shared'
import { recordedAccelerator } from '../../shared/screen-snap-accelerator.js'
import { setMainUiLanguage } from '../i18n/main-i18n.js'
import chinese from '../../shared/i18n/locales/zh-CN.json'
import { ScreenSnapShortcut } from './screen-snap-shortcut.js'

const callbacks = vi.hoisted(() => new Map<string, () => void>())
const notice = vi.hoisted(() => ({ created: vi.fn(), show: vi.fn(), once: vi.fn() }))
vi.mock('electron', () => ({
  app: { getName: () => 'Cowoo', getLocale: () => 'zh-CN' },
  Notification: class {
    constructor(options: unknown) {
      notice.created(options)
    }
    static isSupported = () => true
    show = notice.show
    once = notice.once
  },
  globalShortcut: {
    register(key: string, action: () => void) {
      if (callbacks.has(key)) return false
      callbacks.set(key, action)
      return true
    },
    unregister: (key: string) => callbacks.delete(key)
  }
}))

const settings = ScreenSnapSettingsSchema.parse({})
const custom = { ...settings, shortcut: 'Control+Alt+Shift+4' }
const input = { metaKey: false, ctrlKey: true, altKey: true, shiftKey: true }

beforeEach(() => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
})

afterEach(() => {
  vi.restoreAllMocks()
  callbacks.clear()
})

it('uses physical key codes for Option and Shift combinations and requires a modifier', () => {
  expect(recordedAccelerator({ ...input, code: 'Digit4' })).toBe(custom.shortcut)
  expect(recordedAccelerator({ ...input, code: 'KeyK' })).toBe('Control+Alt+Shift+K')
  expect(recordedAccelerator({ ...input, ctrlKey: false, shiftKey: false, code: 'Space' })).toBe(
    DEFAULT_SCREEN_SNAP_SHORTCUT
  )
  expect(recordedAccelerator({ ...input, code: 'Escape' })).toBeNull()
  expect(
    recordedAccelerator({ ...input, ctrlKey: false, altKey: false, shiftKey: false, code: 'KeyA' })
  ).toBeNull()
})

it('keeps just one configurable toggle across changes, reset and recording cancellation', () => {
  const trigger = vi.fn()
  const shortcut = new ScreenSnapShortcut(trigger)
  shortcut.apply(settings)
  expect([...callbacks.keys()]).toEqual([DEFAULT_SCREEN_SNAP_SHORTCUT])
  shortcut.record(true, settings)
  expect(callbacks.size).toBe(0)
  shortcut.record(false, settings)
  shortcut.record(false, settings)
  expect(shortcut.getStatus()).toBe('registered')
  shortcut.save(settings, custom, () => {
    expect(callbacks.has(settings.shortcut)).toBe(true)
    expect(callbacks.has(custom.shortcut)).toBe(true)
  })
  expect([...callbacks.keys()]).toEqual([custom.shortcut])
  callbacks.get(custom.shortcut)!()
  expect(trigger).toHaveBeenCalledOnce()
  shortcut.save(custom, settings, vi.fn())
  expect([...callbacks.keys()]).toEqual([DEFAULT_SCREEN_SNAP_SHORTCUT])
  shortcut.save(settings, { ...settings, enabled: false }, vi.fn())
  expect(callbacks.size).toBe(0)
})

it('preserves the active binding and preferences on conflicts or invalid input', () => {
  const other = vi.fn()
  const persist = vi.fn()
  const trigger = vi.fn()
  callbacks.set(custom.shortcut, other)
  const shortcut = new ScreenSnapShortcut(trigger)
  shortcut.apply(settings)
  expect(shortcut.save(settings, custom, persist)).toBe('conflict')
  for (const key of ['K', 'Escape', 'Control+Control+X', 'Alt+Escape', 'Alt+Shift']) {
    expect(shortcut.save(settings, { ...settings, shortcut: key }, persist)).toBe('invalid')
  }
  expect(persist).not.toHaveBeenCalled()
  expect(shortcut.getStatus()).toBe('registered')
  callbacks.get(settings.shortcut)!()
  expect(trigger).toHaveBeenCalledOnce()
  shortcut.dispose()
  expect([...callbacks.entries()]).toEqual([[custom.shortcut, other]])
})

it('releases the tentative reservation if persistence fails', () => {
  const shortcut = new ScreenSnapShortcut(vi.fn())
  shortcut.apply(settings)
  expect(() =>
    shortcut.save(settings, custom, () => {
      throw new Error('write failed')
    })
  ).toThrow('write failed')
  expect([...callbacks.keys()]).toEqual([settings.shortcut])
  shortcut.record(true, settings)
  shortcut.dispose()
  shortcut.record(false, settings)
  expect(callbacks.size).toBe(0)
})

it('allows changing a saved shortcut taken by another app while disabled', () => {
  const shortcut = new ScreenSnapShortcut(vi.fn())
  const persist = vi.fn()
  callbacks.set(settings.shortcut, vi.fn())
  shortcut.save({ ...settings, enabled: false }, settings, persist)
  expect(persist).toHaveBeenCalledOnce()
  expect(shortcut.getStatus()).toBe('conflict')
  callbacks.delete(settings.shortcut)
  shortcut.save(settings, settings, persist)
  expect(shortcut.getStatus()).toBe('registered')
  shortcut.save(settings, custom, persist)
  expect([...callbacks.keys()]).toEqual([custom.shortcut])
})

it('registers immediately but notifies once in the initialized UI language and navigates on click', async () => {
  callbacks.set(settings.shortcut, vi.fn())
  const navigate = vi.fn()
  const shortcut = new ScreenSnapShortcut(vi.fn())
  shortcut.apply(settings)
  expect(shortcut.getStatus()).toBe('conflict')
  expect(notice.created).not.toHaveBeenCalled()
  await setMainUiLanguage('system')
  shortcut.notifyConflict(settings, navigate)
  shortcut.notifyConflict(settings, navigate)
  expect(notice.created).toHaveBeenCalledExactlyOnceWith({
    title: 'Cowoo',
    body: chinese.screenSnap.conflict
  })
  expect(notice.show).toHaveBeenCalledOnce()
  expect(navigate).not.toHaveBeenCalled()
  expect(notice.once).toHaveBeenCalledExactlyOnceWith('click', navigate)
  notice.once.mock.calls[0]![1]()
  expect(navigate).toHaveBeenCalledOnce()
})
