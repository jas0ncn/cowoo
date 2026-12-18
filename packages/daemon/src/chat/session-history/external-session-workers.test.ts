import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { createExternalSessionWorkers } from './external-session-workers.js'

const instances: TestWorker[] = []
class TestWorker extends EventEmitter {
  constructor() {
    super()
    instances.push(this)
  }
  ref = vi.fn()
  unref = vi.fn()
  terminate = vi.fn(async () => 0)
  postMessage = vi.fn()
}
vi.mock('node:worker_threads', () => ({
  get Worker() {
    return TestWorker
  }
}))

it('reclaims idle and stalled workers, isolates old exits and rejects pending work at shutdown', async () => {
  vi.useFakeTimers()
  const pool = createExternalSessionWorkers()
  const provider = pool.providers[0]!
  try {
    const first = provider.listRawSessions()
    const worker = instances[0]!
    worker.emit('message', { id: 1, value: [] })
    expect(await first).toEqual([])
    vi.advanceTimersByTime(60_000)
    expect(worker.terminate).toHaveBeenCalledOnce()
    const stalled = provider.listRawSessions()
    worker.emit('exit', 1)
    vi.advanceTimersByTime(300_000)
    await expect(stalled).rejects.toThrow('stopped responding')
    expect(instances[1]!.terminate).toHaveBeenCalledOnce()
    const pending = provider.listRawSessions()
    const rejected = expect(pending).rejects.toThrow('has stopped')
    await pool.close()
    await rejected
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    await pool.close()
    vi.useRealTimers()
  }
})
