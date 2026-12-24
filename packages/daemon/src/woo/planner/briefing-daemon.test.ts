import { ClaudeSdkAdapter } from '@cowoo/agent-engine'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { startDaemonServer, type RunningDaemon } from '../../server/daemon-http-server.js'

it('delivers the final private briefing once without exposing reasoning or draft text', async () => {
  const home = await mkdtemp(join(tmpdir(), 'cowoo-digest-'))
  vi.stubEnv('COWOO_DAEMON_RUNTIME_FILE', join(home, 'daemon.json'))
  let daemon: RunningDaemon | undefined
  try {
    const d = (daemon = await startDaemonServer({ cowooHome: home }))
    const call = async (path: string, body?: unknown, method = body ? 'POST' : 'GET') => {
      const response = await fetch(`http://${d.host}:${d.port}/api/${path}`, {
        method,
        headers: { Authorization: 'Bearer ' + d.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      const result = await response.json()
      expect(response.ok, JSON.stringify(result)).toBe(true)
      return result
    }
    const model = vi
      .spyOn(ClaudeSdkAdapter.prototype, 'runTurn')
      .mockImplementation(async function* () {
        yield { type: 'message_delta', text: 'Early draft', itemId: 'draft' }
        yield { type: 'thinking_delta', text: 'Private reasoning' }
        yield { type: 'message_delta', text: 'Upgrade tests ', itemId: 'final' }
        yield { type: 'message_delta', text: 'passed.', itemId: 'final' }
      })
    const { settings } = await call('settings/woo')
    await call('settings/woo', { ...settings, engine: 'claude', dailyReviewEnabled: false }, 'PUT')
    await call('woo/items/briefing/create', {
      title: 'Release',
      operationKey: 'digest',
      dueAt: Date.now() + 500
    })
    await vi.waitFor(async () => expect((await call('woo/items')).closed).toHaveLength(1), {
      timeout: 6000
    })
    expect(model).toHaveBeenCalledTimes(1)
    expect(
      (await call('woo/messages')).messages.map((m: { content: string }) => m.content)
    ).toEqual(['Upgrade tests passed.'])
  } finally {
    await daemon?.close()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    await rm(home, { recursive: true, force: true, maxRetries: 4 })
  }
}, 15000)
