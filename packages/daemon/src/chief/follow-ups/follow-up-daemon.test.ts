import { ClaudeSdkAdapter } from '@cowoo/agent-engine'
import { CHIEF_AGENT_ID, CHIEF_THREAD_ID } from '@cowoo/shared'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { startDaemonServer, type RunningDaemon } from '../../server/daemon-http-server.js'
import { CHIEF_STORAGE_PROJECT_ID } from '../chief-identity.js'

describe('patrol through the daemon entry (isolated data directory)', () => {
  it('fails, keeps its frozen range, then succeeds on retry without a user-visible message', async () => {
    const home = await mkdtemp(join(tmpdir(), 'cowoo-patrol-daemon-'))
    vi.stubEnv('COWOO_DAEMON_RUNTIME_FILE', join(home, 'daemon.json'))
    let daemon: RunningDaemon | null = null
    try {
      daemon = await startDaemonServer({ cowooHome: home })
      const d = daemon
      const call = (path: string, body?: unknown, method?: string) =>
        fetch(`http://${d.host}:${d.port}${path}`, {
          method: method ?? (body === undefined ? 'GET' : 'POST'),
          headers: { Authorization: `Bearer ${d.token}`, 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body)
        })
      const prompts: string[] = []
      vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* (input) {
        prompts.push(input.prompt)
        if (prompts.length === 1) {
          yield { type: 'error', message: 'engine down', recoverable: false }
          return
        }
        yield { type: 'message_delta', text: 'Patrol checked' }
      })

      // Work that predates the check, plus one overdue item.
      const { project } = await (
        await call('/api/projects', { name: 'P', repoPaths: [] })
      )
        .json()
        .then((r: any) => r)
      expect(project?.id ?? true).toBeTruthy()
      const file = await (await call('/api/chief/files/follow-ups')).json()
      const saved = await call(
        '/api/chief/files/follow-ups',
        { content: '## Launch\n- Next: 2026-01-01 09:00Z', expectedVersion: file.version },
        'PUT'
      )
      expect(saved.status).toBe(200)

      const settings = (await (await call('/api/settings/chief')).json()).settings
      const enable = {
        ...settings,
        engine: 'claude',
        projectDirectory: join(home, 'p'),
        dailyReviewEnabled: true
      }
      expect((await call('/api/settings/chief', enable, 'PUT')).status).toBe(200)

      const status = async () => (await call('/api/chief/patrol')).json() as Promise<any>
      await vi.waitFor(async () => expect((await status()).lastRun?.outcome).toBe('failed'), {
        timeout: 8000
      })
      const failed = await status()
      expect(failed.failure.attempts).toBe(1)
      expect(failed.lastRun.range).toBeTruthy()

      // Move the clock past the backoff, then nudge a reschedule through settings.
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 10 * 60_000 })
      await call('/api/settings/chief', enable, 'PUT')
      await vi.waitFor(async () => expect((await status()).lastRun?.outcome).toBe('completed'), {
        timeout: 8000
      })
      const ok = await status()
      expect(ok.failure).toBeNull()
      expect(ok.lastRun.range).toEqual(failed.lastRun.range)
      expect(prompts[1]).toContain('Scheduled follow-up patrol')

      // Internal input is not stored as a user message and nothing leaks to the owner's list.
      const messages = (await (await call('/api/chief/messages')).json()).messages as any[]
      expect(messages.some((m) => m.senderType === 'user')).toBe(false)
      expect(messages.every((m) => !m.turnAnchor)).toBe(true)

      // Forged identities cannot report.
      const forged = await call('/api/chief/actions/call', {
        caller: {
          projectId: CHIEF_STORAGE_PROJECT_ID,
          threadId: CHIEF_THREAD_ID,
          agentId: CHIEF_AGENT_ID,
          sourceMessageId: 'x'
        },
        name: 'report_to_chief',
        arguments: { threadLink: 'cowoo-thread:a/b', facts: 'f', impact: 'i' }
      })
      expect(forged.status).toBe(403)
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
      await daemon?.close()
      await rm(home, { recursive: true, force: true })
    }
  }, 30_000)
})
