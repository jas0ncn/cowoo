import { expect, it, vi } from 'vitest'
import { navigationListener } from './navigation-listener.js'

const on = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ ipcRenderer: { on } }))

it('delivers the latest pre-mount navigation once, including an untargeted Settings request', () => {
  const subscribe = navigationListener<string | undefined>('open-settings')
  const [channel, publish] = on.mock.calls[0]!
  expect(channel).toBe('cowoo:open-settings')
  publish({}, 'about')
  publish({}, 'screenSnap')
  const listener = vi.fn()
  const off = subscribe(listener)
  expect(listener).toHaveBeenCalledExactlyOnceWith('screenSnap')
  off()
  const next = vi.fn()
  const unsub = subscribe(next)
  expect(next).not.toHaveBeenCalled()
  publish({}, 'screenSnap')
  expect(next).toHaveBeenCalledExactlyOnceWith('screenSnap')
  unsub()
  publish({}, 'about')
  publish({}, undefined)
  const reopened = vi.fn()
  subscribe(reopened)
  expect(reopened).toHaveBeenCalledExactlyOnceWith(undefined)
})
