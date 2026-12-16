import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { MacScreenHelperClient } from './mac-screen-helper-client.js'

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn }))
vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/test' } }))

it('keeps a cold helper alive through startup and restores the normal request timeout', async () => {
  vi.useFakeTimers()
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn()
  })
  const requests: number[] = []
  child.stdin.on('data', (chunk: Buffer) => requests.push(JSON.parse(chunk.toString()).id))
  spawn.mockReturnValue(child)
  const client = new MacScreenHelperClient()
  try {
    client.warmUp()
    const hitTest = client.request('hitTest', {})
    expect(spawn).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(900)
    expect(child.kill).not.toHaveBeenCalled()
    child.stdout.write(JSON.stringify({ id: requests[0], data: {} }) + '\n')
    child.stdout.write(JSON.stringify({ id: requests[1], data: { candidates: [] } }) + '\n')
    await expect(hitTest).resolves.toEqual({ candidates: [] })

    const subsequent = client.request('hitTest', {})
    await vi.advanceTimersByTimeAsync(650)
    await expect(subsequent).resolves.toBeUndefined()
    expect(child.kill).toHaveBeenCalledOnce()
  } finally {
    client.dispose()
    vi.useRealTimers()
  }
})

it('multiplexes passive clicks by watch id and only reaps the helper after disarming', async () => {
  vi.useFakeTimers()
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn()
  })
  const client = new MacScreenHelperClient()
  spawn.mockReturnValue(child)
  const click = vi.fn()
  const unavailable = vi.fn()
  const write = (message: object) => child.stdout.write(JSON.stringify(message) + '\n')
  try {
    const off = client.watchDesktopClick({}, click, unavailable)
    write({ id: 1, data: { active: true } })
    await vi.advanceTimersByTimeAsync(61_000)
    expect(child.kill).not.toHaveBeenCalled()
    const ping = client.request('ping', {})
    write({ event: 'desktopBlankClick', watch: 1, x: -12, y: 180 })
    write({ id: 2, data: {} })
    await expect(ping).resolves.toEqual({})
    off()
    write({ event: 'desktopBlankClick', watch: 1, x: -12, y: 180 })
    write({ id: 3, data: { active: false } })
    expect(click).toHaveBeenCalledExactlyOnceWith({ x: -12, y: 180 })
    await vi.advanceTimersByTimeAsync(61_000)
    expect(child.kill).toHaveBeenCalledOnce()
    expect(unavailable).not.toHaveBeenCalled()
  } finally {
    client.dispose()
    vi.useRealTimers()
  }
})
