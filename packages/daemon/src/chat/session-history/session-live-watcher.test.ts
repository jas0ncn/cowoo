import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { SessionLiveWatcher } from './session-live-watcher.js'

const watch = vi.hoisted(() => vi.fn())
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  watch
}))

it('shares concurrent opens and releases every watcher exactly once', async () => {
  const close = vi.fn()
  watch.mockImplementation(() => Object.assign(new EventEmitter(), { close }))
  const resolveWatchTarget = vi.fn(async () => '/session.jsonl')
  const watcher = new SessionLiveWatcher({ resolveWatchTarget }, vi.fn())
  for (let i = 0; i < 100; i++) {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => watcher.watchSession('claude', 'a'))
    )
    expect(results.every(Boolean)).toBe(true)
    watcher.unwatchSession('claude', 'a')
  }
  watcher.closeAll()
  expect(resolveWatchTarget).toHaveBeenCalledTimes(100)
  expect(close).toHaveBeenCalledTimes(100)
})

it('invalidates pending opens on unsubscribe and shutdown without cancelling a replacement', async () => {
  watch.mockClear()
  watch.mockImplementation(() => Object.assign(new EventEmitter(), { close: vi.fn() }))
  const watcher = new SessionLiveWatcher(
    { resolveWatchTarget: async () => '/session.jsonl' },
    vi.fn()
  )
  const first = watcher.watchSession('claude', 'a')
  watcher.unwatchSession('claude', 'a')
  const second = watcher.watchSession('claude', 'a')
  watcher.closeAll()
  const third = watcher.watchSession('claude', 'a')
  expect(await Promise.all([first, second, third])).toEqual([false, false, true])
  expect(watch).toHaveBeenCalledTimes(1)
  watcher.closeAll()
})
