import { ClaudeSdkAdapter } from '@cowoo/agent-engine'
import { WOO_AGENT_ID, WOO_THREAD_ID } from '@cowoo/shared'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { startDaemonServer, type RunningDaemon } from '../../server/daemon-http-server.js'
import { WOO_STORAGE_PROJECT_ID } from '../woo-identity.js'

describe('patrol through the daemon entry (isolated data directory)', () => {
  it.each([true, false])(
    'retries a frozen batch with notification delivery set to %s',
    async (notify) => {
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
        const receipts: string[] = []
        vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* (input) {
          prompts.push(input.prompt)
          const scoped = async (path: string, body?: unknown) =>
            fetch(input.env?.['COWOO_DAEMON_URL'] + path, {
              method: body ? 'POST' : 'GET',
              headers: {
                Authorization: 'Bearer ' + input.env?.['COWOO_TURN_TOKEN'],
                'Content-Type': 'application/json'
              },
              body: body ? JSON.stringify(body) : undefined
            })
          expect(input.permissionMode).toBe('ask')
          const ctx = await (await scoped('/api/cli/context')).json()
          expect(ctx.wooRole).toBe('patrol')
          expect(ctx.capabilities).toContain('woo.notify')
          expect(ctx.capabilities).not.toContain('woo.dispatch')
          expect((await scoped('/api/woo/dispatches', {})).status).toBe(403)
          expect((await scoped('/api/woo/learned-preferences/removals', {})).status).toBe(403)
          if (notify) {
            const response = await scoped('/api/woo/notifications', { text: 'Decision needed' })
            expect(response.status).toBe(200)
            receipts.push((await response.json()).message_id)
          }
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
        const file = await (await call('/api/woo/files/follow-ups')).json()
        const saved = await call(
          '/api/woo/files/follow-ups',
          { content: '## Launch\n- Next: 2026-01-01 09:00Z', expectedVersion: file.version },
          'PUT'
        )
        expect(saved.status).toBe(200)

        const settings = (await (await call('/api/settings/woo')).json()).settings
        const enable = {
          ...settings,
          engine: 'claude',
          permissionMode: 'full-access',
          projectDirectory: join(home, 'p'),
          dailyReviewEnabled: true
        }
        expect((await call('/api/settings/woo', enable, 'PUT')).status).toBe(200)

        const status = async () => (await call('/api/woo/patrol')).json() as Promise<any>
        await vi.waitFor(async () => expect((await status()).lastRun?.outcome).toBe('failed'), {
          timeout: 8000
        })
        const failed = await status()
        expect(failed.failure.attempts).toBe(1)
        expect(failed.lastRun.range).toBeTruthy()

        // Move the clock past the backoff, then nudge a reschedule through settings.
        vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 10 * 60_000 })
        await call('/api/settings/woo', enable, 'PUT')
        await vi.waitFor(async () => expect((await status()).lastRun?.outcome).toBe('completed'), {
          timeout: 8000
        })
        const ok = await status()
        expect(ok.failure).toBeNull()
        expect(ok.lastRun.range).toEqual(failed.lastRun.range)
        expect(prompts[1]).toContain('Scheduled follow-up patrol')

        // Internal input is not stored as a user message and nothing leaks to the owner's list.
        const messages = (await (await call('/api/woo/messages')).json()).messages as any[]
        expect(messages.some((m) => m.senderType === 'user')).toBe(false)
        expect(messages.every((m) => !m.turnAnchor)).toBe(true)
        expect(messages.filter((m) => m.content === 'Decision needed')).toHaveLength(notify ? 1 : 0)
        if (notify) {
          expect(receipts).toHaveLength(2)
          expect(receipts[0]).toBeTruthy()
          expect(receipts[1]).toBe(receipts[0])
        }

        // Forged identities cannot report.
        const forged = await call('/api/woo/reports', {
          caller: {
            projectId: WOO_STORAGE_PROJECT_ID,
            threadId: WOO_THREAD_ID,
            agentId: WOO_AGENT_ID,
            sourceMessageId: 'x'
          },
          name: 'report_to_woo',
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
    },
    30_000
  )
})
