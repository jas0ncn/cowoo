import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { handleFolderPicker } from './web-native-folder-picker.mjs'

const probe = vi.hoisted(() => vi.fn())
vi.mock('node:fs/promises', () => ({ stat: probe }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

function request() {
  const req = Readable.from([Buffer.from('{"defaultPath":"/fixture"}')])
  req.method = 'POST'
  req.headers = { 'content-type': 'application/json' }
  const res = Object.assign(new EventEmitter(), { writeHead: vi.fn(), end: vi.fn() })
  return { res, done: handleFolderPicker(req, res) }
}

it.each(['disconnect', 'timeout'])(
  'releases the picker lock on %s even if the directory probe hangs',
  async (reason) => {
    vi.stubEnv('COWOO_WEB_NATIVE_PICKER', '1')
    const timeout = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
    const entered = Promise.withResolvers()
    probe.mockImplementationOnce(() => {
      entered.resolve()
      return new Promise(() => {})
    })
    const first = request()
    await entered.promise
    const concurrent = request()
    await concurrent.done
    expect(concurrent.res.writeHead.mock.calls[0][0]).toBe(409)
    if (reason === 'timeout') timeout.abort()
    else {
      first.res.destroyed = true
      first.res.emit('close')
    }
    await first.done
    if (reason === 'timeout')
      expect(JSON.parse(first.res.end.mock.calls[0][0])).toEqual({ supported: true, paths: [] })
    else expect(first.res.end).not.toHaveBeenCalled()
    vi.stubEnv('COWOO_WEB_NATIVE_PICKER', '0')
    const next = request()
    await next.done
    expect(next.res.writeHead.mock.calls[0][0]).toBe(501)
  }
)
