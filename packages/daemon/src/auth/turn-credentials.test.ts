import { expect, it } from 'vitest'
import { TurnCredentials } from './turn-credentials.js'

it('binds a session bearer to exactly one active grant and rejects stale cleanup', () => {
  const credentials = new TurnCredentials()
  const identity = { projectId: 'project', threadId: 'thread', agentId: 'agent' }
  const session = credentials.createSession(identity)
  const resolve = () => credentials.resolve(session.token)
  expect(resolve()).toBeNull()

  const first = new AbortController()
  const end = session.begin('one', true, first.signal, { permissionMode: 'full-access' })
  expect(resolve()?.caller).toEqual({ ...identity, sourceMessageId: 'one' })
  expect(() => session.begin('two', false, first.signal)).toThrow()
  end()
  expect(resolve()).toBeNull()

  const next = new AbortController()
  session.begin('two', false, next.signal, { permissionMode: 'ask' })
  first.abort()
  end()
  expect(resolve()).toMatchObject({
    caller: { ...identity, sourceMessageId: 'two' },
    browser: false,
    permissionMode: 'ask'
  })
  next.abort()
  expect(resolve()).toBeNull()

  session.begin('three', true, new AbortController().signal)
  session.revoke()
  expect(resolve()).toBeNull()
  expect(() => session.begin('four', true, new AbortController().signal)).toThrow()
})
