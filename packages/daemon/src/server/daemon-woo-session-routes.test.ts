import { ClaudeSdkAdapter, type AgentTurnInput } from '@cowoo/agent-engine'
import { WOO_AGENT_ID, WOO_THREAD_ID, type Message } from '@cowoo/shared'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { WOO_STORAGE_PROJECT_ID } from '../woo/woo-identity.js'
import { startDaemonServer, type RunningDaemon } from './daemon-http-server.js'

function ownerRequest(daemon: RunningDaemon, path: string, body?: unknown, method?: string) {
  return fetch(`http://${daemon.host}:${daemon.port}${path}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { Authorization: `Bearer ${daemon.token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
}

async function withDaemon(run: (daemon: RunningDaemon, home: string) => Promise<void>) {
  const home = await mkdtemp(join(tmpdir(), 'cowoo-woo-session-'))
  vi.stubEnv('COWOO_DAEMON_RUNTIME_FILE', join(home, 'daemon.json'))
  try {
    const daemon = await startDaemonServer({ cowooHome: home })
    try {
      await run(daemon, home)
    } finally {
      await daemon.close()
    }
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    await rm(home, { force: true, recursive: true })
  }
}

describe('Woo main session', () => {
  it('opens with zero projects and excludes its reserved identity from ordinary routes', async () => {
    await withDaemon(async (daemon) => {
      const request = (path: string, body?: unknown, method?: string) =>
        ownerRequest(daemon, path, body, method)
      expect((await fetch(`http://${daemon.host}:${daemon.port}/api/woo/session`)).status).toBe(401)
      expect(await (await request('/api/projects')).json()).toEqual({ projects: [] })
      expect(await (await request('/api/woo/session')).json()).toEqual({
        agentId: WOO_AGENT_ID,
        threadId: WOO_THREAD_ID,
        status: 'idle'
      })
      expect((await request('/api/woo/messages', { content: 'First request' })).status).toBe(400)
      expect((await request(`/api/threads/${WOO_THREAD_ID}/messages`)).status).toBe(404)
      expect(
        (await request(`/api/projects/${WOO_STORAGE_PROJECT_ID}`, undefined, 'DELETE')).status
      ).toBe(404)
      const caller = {
        projectId: WOO_STORAGE_PROJECT_ID,
        threadId: WOO_THREAD_ID,
        agentId: WOO_AGENT_ID,
        sourceMessageId: 'forged-message'
      }
      expect((await request('/api/woo/actions/list', { caller })).status).toBe(403)
      expect(
        (await request('/api/woo/work/search', { caller, name: 'woo_search_work' })).status
      ).toBe(403)
    })
  })

  it('serializes requests, validates quotes, and reconstructs a failed native session from stored history', async () => {
    await withDaemon(async (daemon, home) => {
      const requests: AgentTurnInput[] = []
      const firstTurn = Promise.withResolvers<void>()
      vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* (input) {
        requests.push(input)
        if (requests.length === 1) {
          await firstTurn.promise
          yield { type: 'session_init', nativeSessionId: 'expired-native-session' }
          yield { type: 'message_delta', text: 'First response' }
        } else if (requests.length === 2) {
          yield {
            type: 'error',
            message: 'Handle expired',
            recoverable: false,
            resumeFailure: 'failed'
          }
        } else {
          yield { type: 'session_init', nativeSessionId: 'replacement-native-session' }
          yield { type: 'message_delta', text: 'Rebuilt response' }
        }
      })
      const request = (path: string, body?: unknown, method?: string) =>
        ownerRequest(daemon, path, body, method)
      const { settings } = await (await request('/api/settings/woo')).json()
      expect(
        (
          await request(
            '/api/settings/woo',
            {
              ...settings,
              engine: 'claude',
              projectDirectory: join(home, 'projects')
            },
            'PUT'
          )
        ).status
      ).toBe(200)
      const readMessages = async (): Promise<Message[]> =>
        (await (await request('/api/woo/messages')).json()).messages
      try {
        const sent = await request('/api/woo/messages', { content: 'First request' })
        expect(sent.status).toBe(201)
        const { userMessage } = (await sent.json()) as { userMessage: Message }
        await vi.waitFor(() => expect(requests).toHaveLength(1))
        const quote = {
          scope: 'message',
          sourceMessageId: userMessage.id,
          parts: [{ messageId: userMessage.id, text: userMessage.content }]
        }
        const invalid = { ...quote, parts: [{ messageId: userMessage.id, text: 'Changed' }] }
        expect(
          (await request('/api/woo/messages', { content: 'Invalid', quote: invalid })).status
        ).toBe(400)
        expect(
          (await request('/api/woo/messages', { content: 'Second request', quote })).status
        ).toBe(201)
        expect(requests).toHaveLength(1)
        expect((await readMessages()).some((message) => message.content === 'Second request')).toBe(
          true
        )

        // A real turn credential can call its own tools, but it cannot read the Owner HTTP routes.
        const env = requests[0]!.mcpServers?.[0]?.env
        const token = env?.['COWOO_DAEMON_TOKEN']
        expect(token).toBeTruthy()
        expect(token).not.toBe(daemon.token)
        const scoped = (path: string, body?: unknown) =>
          fetch(`http://${daemon.host}:${daemon.port}${path}`, {
            method: body ? 'POST' : 'GET',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: body ? JSON.stringify(body) : undefined
          })
        const caller = {
          projectId: env?.['COWOO_PROJECT_ID'],
          threadId: env?.['COWOO_THREAD_ID'],
          agentId: env?.['COWOO_AGENT_ID'],
          sourceMessageId: env?.['COWOO_MESSAGE_ID']
        }
        expect((await scoped('/api/woo/messages')).status).toBe(403)
        expect((await scoped('/api/projects')).status).toBe(403)
        expect((await scoped('/api/woo/actions/list', {})).status).toBe(200)
        const ctx = await (await scoped('/api/cli/context')).json()
        expect(ctx.wooRole).toBe('owner')
        expect(ctx.capabilities).toContain('woo.dispatch')
        expect(ctx.capabilities).not.toContain('woo.notify')
        expect((await scoped('/api/woo/work/search', { query: '' })).status).toBe(200)
        expect((await scoped('/api/woo/notifications', { text: 'forged' })).status).toBe(403)
        expect((await scoped('/api/woo/actions/call', {})).status).toBe(403)
        expect(
          (
            await scoped('/api/woo/actions/list', {
              caller: { ...caller, agentId: 'forged-agent' }
            })
          ).status
        ).toBe(400)

        firstTurn.resolve()
        await vi.waitFor(async () => {
          expect(
            (await readMessages()).map(({ content, status }) => [content, status])
          ).toContainEqual(['Rebuilt response', 'done'])
        })
        expect(requests).toHaveLength(3)
        expect(requests[1]?.resumeHandle?.nativeSessionId).toBe('expired-native-session')
        expect(requests[2]?.resumeHandle).toBeUndefined()
        expect(requests[2]?.prompt).toContain('First response')
        expect(requests[2]?.prompt).toContain('Second request')
        const second = (await readMessages()).find(
          (message) => message.content === 'Second request'
        )
        expect(second?.replyToMessageId).toBe(userMessage.id)
        expect(await (await request(`/api/woo/messages/${userMessage.id}`)).json()).toMatchObject({
          message: { id: userMessage.id }
        })
      } finally {
        firstTurn.resolve()
      }
    })
  })
})
