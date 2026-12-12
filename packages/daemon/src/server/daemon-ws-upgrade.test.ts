import type { WebSocket } from 'ws'
import { expect, it, vi } from 'vitest'
import { broadcastDaemonEvent } from './daemon-ws-upgrade.js'

const socket = (bufferedAmount: number) => ({
  OPEN: 1,
  readyState: 1,
  bufferedAmount,
  terminate: vi.fn(),
  send: vi.fn()
})
it('disconnects only the slow subscriber and keeps sending ordered events to others', () => {
  const slow = socket(8 * 1024 * 1024 - 1)
  const healthy = socket(10)
  const clients = new Set([slow, healthy] as unknown as WebSocket[])
  const event = { kind: 'daemon_ready' as const, version: '1' }
  broadcastDaemonEvent(clients, event)
  expect(slow.terminate).toHaveBeenCalledOnce()
  expect(slow.send).not.toHaveBeenCalled()
  expect(healthy.send).toHaveBeenCalledWith(JSON.stringify(event))
  expect(healthy.terminate).not.toHaveBeenCalled()
})
