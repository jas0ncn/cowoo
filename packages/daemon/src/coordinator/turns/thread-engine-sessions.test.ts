import { expect, it, vi } from 'vitest'
import type { AgentTurnInput } from '@cowoo/agent-engine'
import { TurnCredentials } from '../../auth/turn-credentials.js'
import { ThreadEngineSessions } from './thread-engine-sessions.js'

const input: AgentTurnInput = {
  engine: 'codex',
  cwd: '/repo',
  prompt: 'hello',
  systemContext: 'context',
  signal: new AbortController().signal,
  permissionMode: 'ask',
  resumeHandle: { engine: 'codex', transport: 'codex-app-server', nativeSessionId: 'saved' }
}
const grant = (id: string, threadId = 't') => ({
  caller: { projectId: 'p', threadId, agentId: 'a', sourceMessageId: id },
  browser: false,
  permissionMode: 'ask' as const
})

it('reuses an idle process with a fresh grant and retires it on a trust change', async () => {
  const pool = new ThreadEngineSessions()
  const credentials = new TurnCredentials()
  const session = await pool.checkout(input, grant('one'), credentials)
  const close = vi.fn()
  session.resource = { close }
  pool.activate('one')
  const token = session.credentials.token
  expect(credentials.resolve(token)?.caller.sourceMessageId).toBe('one')
  await pool.release('one', 'saved')
  expect(credentials.resolve(token)).toBeNull()

  expect(await pool.checkout({ ...input, prompt: 'again' }, grant('two'), credentials)).toBe(
    session
  )
  pool.activate('two')
  expect(credentials.resolve(token)?.caller.sourceMessageId).toBe('two')
  await pool.release('two', 'saved')

  const next = await pool.checkout(
    input,
    { ...grant('three'), origin: { provider: 'feishu', senderTrustTier: 'collaborator' } },
    credentials
  )
  expect(next.credentials.token).not.toBe(token)
  expect(close).toHaveBeenCalledOnce()
  await pool.release('three')
})

it('evicts least recently used idle processes and expires the rest', async () => {
  vi.useFakeTimers()
  try {
    const pool = new ThreadEngineSessions()
    const credentials = new TurnCredentials()
    const closed: string[] = []
    for (const id of ['a', 'b', 'c', 'd']) {
      const session = await pool.checkout(input, grant(id, id), credentials)
      session.resource = {
        close() {
          closed.push(id)
        }
      }
      pool.activate(id)
      await pool.release(id, 'saved')
    }
    expect(closed).toEqual(['a'])
    await vi.advanceTimersByTimeAsync(600000)
    expect(closed).toEqual(['a', 'b', 'c', 'd'])
  } finally {
    vi.useRealTimers()
  }
})

it.each([
  { cwd: '/another' },
  { forkSession: true },
  { permissionMode: 'full-access' as const },
  { systemContext: 'new developer instructions' },
  { resumeHandle: undefined },
  { resumeHandle: { ...input.resumeHandle!, nativeSessionId: 'different' } }
])('replaces incompatible sessions on %o', async (change) => {
  const pool = new ThreadEngineSessions()
  const credentials = new TurnCredentials()
  const first = await pool.checkout(input, grant('a'), credentials)
  const close = vi.fn()
  first.resource = { close }
  pool.activate('a')
  await pool.release('a', 'saved')
  const next = await pool.checkout({ ...input, ...change }, grant('b'), credentials)
  expect(close).toHaveBeenCalledOnce()
  expect(next.credentials.token).not.toBe(first.credentials.token)
  await pool.release('b')
})

it('revokes a failed process immediately and never reuses its bearer', async () => {
  const pool = new ThreadEngineSessions()
  const credentials = new TurnCredentials()
  const first = await pool.checkout(input, grant('a'), credentials)
  const close = vi.fn()
  first.resource = { close }
  pool.activate('a')
  first.invalidate()
  expect(credentials.resolve(first.credentials.token)).toBeNull()
  await pool.release('a', 'saved')
  expect(close).toHaveBeenCalledOnce()
  const next = await pool.checkout(input, grant('b'), credentials)
  expect(next.credentials.token).not.toBe(first.credentials.token)
  await pool.release('b')
})
