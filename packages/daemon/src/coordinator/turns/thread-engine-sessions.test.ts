import { WOO_AGENT_ID, WOO_THREAD_ID } from '@cowoo/shared'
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
  const token = session.credentials.token
  expect(credentials.resolve(token)?.caller.sourceMessageId).toBe('one')
  await pool.release('one', 'saved')
  expect(credentials.resolve(token)).toBeNull()

  expect(await pool.checkout({ ...input, prompt: 'again' }, grant('two'), credentials)).toBe(
    session
  )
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
  first.invalidate()
  expect(credentials.resolve(first.credentials.token)).toBeNull()
  await pool.release('a', 'saved')
  expect(close).toHaveBeenCalledOnce()
  const next = await pool.checkout(input, grant('b'), credentials)
  expect(next.credentials.token).not.toBe(first.credentials.token)
  await pool.release('b')
})

it('keeps idle ownership when a queued checkout was already aborted', async () => {
  const pool = new ThreadEngineSessions()
  const credentials = new TurnCredentials()
  const first = await pool.checkout(input, grant('a'), credentials)
  const close = vi.fn()
  first.resource = { close }
  await pool.release('a', 'saved')

  await expect(
    pool.checkout({ ...input, signal: AbortSignal.abort() }, grant('b'), credentials)
  ).rejects.toMatchObject({ name: 'AbortError' })
  await pool.release('b')
  await pool.clear()
  expect(close).toHaveBeenCalledOnce()
})

it('waits for an exited session to release its resources before opening a replacement', async () => {
  const pool = new ThreadEngineSessions()
  const credentials = new TurnCredentials()
  const first = await pool.checkout(input, grant('a'), credentials)
  const closing = Promise.withResolvers<void>()
  first.resource = { close: () => closing.promise }
  await pool.release('a', 'saved')
  first.invalidate()
  const opened = vi.fn()
  const next = pool.checkout(input, grant('b'), credentials).then((session) => {
    opened()
    return session
  })
  await Promise.resolve()
  expect(opened).not.toHaveBeenCalled()
  closing.resolve()
  expect((await next).credentials.token).not.toBe(first.credentials.token)
  await pool.release('b')
})

it('retires only the selected engine and lets an active turn finish before closing', async () => {
  const pool = new ThreadEngineSessions()
  const credentials = new TurnCredentials()
  const closed: string[] = []
  for (const id of ['active', 'idle', 'other']) {
    const entry = await pool.checkout(
      { ...input, engine: id === 'other' ? 'pi' : 'codex' },
      grant(id, id),
      credentials
    )
    entry.resource = {
      close() {
        closed.push(id)
      }
    }
    if (id !== 'active') await pool.release(id, 'saved')
  }
  await pool.clear({ engine: 'codex' })
  expect(closed).toEqual(['idle'])
  await pool.release('active', 'saved')
  expect(closed).toEqual(['idle', 'active'])
  await pool.clear()
  expect(closed).toEqual(['idle', 'active', 'other'])
})

it('rotates the process and bearer across Feishu collaborators sharing a display name and topic', async () => {
  const pool = new ThreadEngineSessions()
  const credentials = new TurnCredentials()
  const connect = (id: string, collaboratorKey?: string) =>
    pool.checkout(
      input,
      {
        ...grant(id),
        origin: {
          provider: 'feishu',
          externalChatId: 'group',
          nativeGroupBotId: 'bot',
          senderTrustTier: 'collaborator',
          senderDisplayName: 'Rui',
          collaboratorKey
        }
      },
      credentials
    )
  const first = await connect('1', 'a'.repeat(64))
  const close = vi.fn()
  first.resource = { close }
  await pool.release('1', 'saved')
  expect(await connect('2', 'a'.repeat(64))).toBe(first)
  await pool.release('2', 'saved')
  const second = await connect('3', 'b'.repeat(64))
  expect(close).toHaveBeenCalledOnce()
  expect(credentials.resolve(first.credentials.token)).toBeNull()
  expect(credentials.resolve(second.credentials.token)?.caller.sourceMessageId).toBe('3')
  await pool.release('3')

  const missing = await connect('4')
  missing.resource = { close }
  await pool.release('4', 'saved')
  expect(await connect('5')).not.toBe(missing)
  await pool.release('5')
})

it('keeps only the local Woo chat outside the idle budget until explicitly retired', async () => {
  vi.useFakeTimers()
  try {
    const pool = new ThreadEngineSessions()
    const credentials = new TurnCredentials()
    const wooGrant = (id: string) => ({
      ...grant(id),
      caller: { ...grant(id, WOO_THREAD_ID).caller, agentId: WOO_AGENT_ID }
    })
    const first = await pool.checkout(input, wooGrant('first'), credentials)
    const close = vi.fn()
    first.resource = { close }
    await pool.release('first', 'saved')
    const ordinary = vi.fn()
    for (const id of ['a', 'b', 'c', 'd']) {
      const other = await pool.checkout(input, grant(id, id), credentials)
      other.resource = { close: ordinary }
      await pool.release(id, 'saved')
    }
    expect(ordinary).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
    expect(ordinary).toHaveBeenCalledTimes(4)
    expect(close).not.toHaveBeenCalled()
    expect(credentials.resolve(first.credentials.token)).toBeNull()
    expect(await pool.checkout(input, wooGrant('second'), credentials)).toBe(first)
    await pool.release('second', 'saved')
    await pool.clear({ threadId: WOO_THREAD_ID })
    expect(close).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})

it('invalidates a warm session when attachedFolderPaths changes', async () => {
  const pool = new ThreadEngineSessions()
  const credentials = new TurnCredentials()
  const close = vi.fn()
  const withFolder: AgentTurnInput = { ...input, attachedFolderPaths: ['/tmp/extra'] }

  const first = await pool.checkout(input, grant('1'), credentials)
  first.resource = { close }
  await pool.release('1', 'saved')

  const second = await pool.checkout(withFolder, grant('2'), credentials)
  expect(second).not.toBe(first)
  expect(close).toHaveBeenCalledOnce()
  await pool.release('2')
})

it('swallows close rejections and deduplicates concurrent dispose calls', async () => {
  const pool = new ThreadEngineSessions()
  const credentials = new TurnCredentials()
  const deferred = Promise.withResolvers<void>()
  const close = vi.fn(() => deferred.promise)

  const session = await pool.checkout(input, grant('1'), credentials)
  session.resource = { close }
  await pool.release('1', 'saved')

  const clearingA = pool.clear({ threadId: 't' })
  const clearingB = pool.clear({ threadId: 't' })
  session.invalidate()
  deferred.reject(new Error('close failed'))

  await expect(Promise.all([clearingA, clearingB])).resolves.toEqual([undefined, undefined])
  expect(close).toHaveBeenCalledOnce()
})

it('awaits all overlapping disposals for the same key before the next checkout', async () => {
  const pool = new ThreadEngineSessions()
  const credentials = new TurnCredentials()
  const slow = Promise.withResolvers<void>()
  const fast = Promise.withResolvers<void>()

  const first = await pool.checkout(input, grant('1'), credentials)
  const second = await pool.checkout({ ...input, model: 'different' }, grant('2'), credentials)
  first.resource = { close: () => slow.promise }
  second.resource = { close: () => fast.promise }

  const firstCloseDone = pool.release('1')
  const secondCloseDone = pool.release('2')
  fast.resolve()
  await secondCloseDone

  let checkedOut = false
  const nextCheckout = pool.checkout(input, grant('3'), credentials).then((s) => {
    checkedOut = true
    return s
  })
  await new Promise((r) => setTimeout(r, 20))
  expect(checkedOut).toBe(false)

  slow.resolve()
  await Promise.all([firstCloseDone, nextCheckout])
  expect(checkedOut).toBe(true)
  await pool.release('3')
})
