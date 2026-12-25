import { Hono } from 'hono'
import { ClaudeSdkAdapter } from '@cowoo/agent-engine'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { memoryFixture } from '../memory/memory-fixture.test-support.js'
import { buildMemoryContext } from '../memory/memory-context-builder.js'
import { registerWooPreferences } from '../server/daemon-woo-preferences.js'
import { CandidateObservations } from './candidate-observations.js'
import { WooMemoryLearning } from './woo-memory-learning.js'
import { reviewModel } from './woo-look-back-engine.js'
import { WooLookBack, lookBackChoice } from './woo-look-back.js'

let f: ReturnType<typeof memoryFixture>
let observations: CandidateObservations
beforeEach(() => {
  f = memoryFixture()
  observations = new CandidateObservations(
    f.db,
    f.store,
    new WooMemoryLearning(f.db, f.store),
    () => 100
  )
})
afterEach(() => f.database.close())

it('keeps opt-out across startup retries without reading thread evidence', async () => {
  const app = new Hono()
  const review = vi.fn()
  const job = new WooLookBack(
    f.db,
    f.store,
    { readIdentity: review },
    () => review,
    () => {}
  )
  registerWooPreferences(app, f.db, undefined, job)
  const submit = (enabled: unknown) =>
    app.request('/api/woo/look-back', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled })
    })
  expect(lookBackChoice(f.db)).toBeNull()
  expect((await submit('false')).status).toBe(400)
  expect(await (await submit(false)).json()).toEqual({ enabled: false })
  expect(await (await submit(true)).json()).toEqual({ enabled: false })
  expect(await (await app.request('/api/woo/preferences')).json()).toMatchObject({
    lookBack: false,
    revision: 0
  })
  expect(review).not.toHaveBeenCalled()
})

it('uses only related visible owner messages and retries without activating inferred facts', async () => {
  const { db, store, desktop } = f
  const roles = {
    readIdentity: vi.fn(async ({ id }: { id: string }) =>
      id === 'local' ? 'Release planning' : ''
    )
  }
  for (let i = 0; i < 6; i++) {
    db.prepare(
      "INSERT INTO threads(id,project_id,title,created_at,updated_at,hidden) VALUES(?,'a','Launch',1,1,?)"
    ).run('t' + i, Number(i === 3))
    db.prepare(
      "INSERT INTO messages(id,thread_id,sender_type,target_agent_id,created_at,content,origin_json) VALUES(?,?,'user',?,10,?,?)"
    ).run(
      'm' + i,
      't' + i,
      'local',
      [
        '@Local Keep feedback brief',
        '<mention>@Local</mention> Summarize the review',
        'I prefer short reviews'
      ][i] ?? 'I like long reviews',
      i >= 4 ? '{"senderTrustTier":"collaborator"}' : null
    )
  }
  const run = vi
    .fn()
    .mockRejectedValueOnce(Error('interrupted'))
    .mockResolvedValueOnce({ threads: [0, 1, 2, 3, 4, 99], notes: [42] })
    .mockResolvedValueOnce({
      patterns: [
        { text: 'Do not retain this invalid inference', sources: [0, 1, 2, 99] },
        { text: 'I prefer short reviews', sources: [0, 1, 2] }
      ]
    })
  const job = new WooLookBack(
    db,
    store,
    roles,
    () => run,
    () => {}
  )
  expect(job.choose(true)).toBe(true)
  expect(job.status()).toBe('running')
  expect(run).not.toHaveBeenCalled()
  job.start()
  await vi.waitFor(() => expect(job.status()).toBe('failed'))
  job.start(true)
  await vi.waitFor(() => expect(job.status()).toBe('completed'))
  expect(run).toHaveBeenCalledTimes(3)
  expect(run.mock.calls[1]![0]).toContain('Release planning')
  expect(run.mock.calls[1]![0]).not.toContain('short reviews')
  expect(run.mock.calls[2]![0]).not.toContain('long reviews')
  expect(run.mock.calls[2]![0]).not.toContain('@Local')
  expect(run.mock.calls[2]![0]).toContain('Keep feedback brief')
  expect(run.mock.calls[2]![0]).toContain('Summarize the review')
  expect(
    new WooLookBack(
      db,
      store,
      roles,
      () => run,
      () => {}
    ).choose(true)
  ).toBe(true)
  expect(store.list(desktop, { status: 'candidate' }).items).toHaveLength(1)
  expect(observations.suggestions(5, 0).items[0]?.content).toBe('I prefer short reviews')
  expect(store.list(desktop).items).toHaveLength(0)
})

it('recalls a shared note only when relevant and while its grant remains valid', async () => {
  const { db, store } = f
  const agent = { role: 'desktop', subject: { ownerType: 'agent', ownerId: 'global' } } as const
  function note(key: string, content: string) {
    return store.apply(agent, key, {
      action: 'create',
      source: 'manual',
      draft: { title: key, kind: 'knowledge', form: 'note', projectId: 'a', key, content }
    })
  }
  note('hidden', 'The owner prefers five options.')
  const source = note('launch', 'The owner prefers a backup plan.')
  const target = { audience: 'project', projectId: 'a' } as const
  const grant = store.apply(agent, 'grant', {
    action: 'grant',
    id: source.id,
    revision: source.revision,
    target
  })
  const build = () =>
    buildMemoryContext({
      db,
      reader: store,
      audience: { kind: 'woo-owner' },
      taskText: 'backup plan',
      now: 100
    })
  const result = await build()
  expect(result.section).toContain('backup plan')
  expect(result.section).not.toContain('five options')
  expect(result.exposures).toContainEqual({
    id: source.id,
    revision: grant.revision,
    projectId: 'a',
    shared: true
  })
  store.apply(agent, 'revoke', {
    action: 'revoke',
    id: source.id,
    revision: grant.revision,
    target
  })
  expect((await build()).section).toBeNull()
})

it('resumes interrupted reviews once and ignores late results after shutdown', async () => {
  f.db.exec(
    "INSERT INTO threads(id,project_id,title,created_at,updated_at) VALUES('x','a','Launch',1,1); INSERT INTO messages(id,thread_id,sender_type,created_at,content) VALUES('m','x','user',10,'A draft')"
  )
  const deferred = Promise.withResolvers<unknown>()
  const roles = { readIdentity: async () => '' }
  const first = vi.fn(() => deferred.promise)
  const job = new WooLookBack(
    f.db,
    f.store,
    roles,
    () => first,
    () => {}
  )
  job.choose(true)
  await vi.waitFor(() => expect(first).toHaveBeenCalledOnce())
  job.stop()
  const run = vi.fn(async () => ({ notes: [], threads: [] }))
  const pending = new WooLookBack(
    f.db,
    f.store,
    roles,
    () => undefined,
    () => {}
  )
  pending.start()
  expect(pending.status()).toBe('pending')
  const resumed = new WooLookBack(
    f.db,
    f.store,
    roles,
    () => run,
    () => {}
  )
  resumed.start()
  resumed.start()
  deferred.resolve({ threads: [0], notes: [] })
  await vi.waitFor(() => expect(resumed.status()).toBe('completed'))
  expect(run).toHaveBeenCalledOnce()
  resumed.start()
  expect(resumed.status()).toBe('completed')
})

it('waits for an engine and completes an empty workspace without a model call', async () => {
  const run = vi.fn()
  let ready = false
  const job = new WooLookBack(
    f.db,
    f.store,
    { readIdentity: async () => '' },
    () => (ready ? run : undefined),
    () => {}
  )
  job.choose(true)
  expect(job.status()).toBe('pending')
  ready = true
  job.start()
  await vi.waitFor(() => expect(job.status()).toBe('completed'))
  expect(run).not.toHaveBeenCalled()
})

it('skips disabled engines and aborts/closes the adapter stream on early interruption', async () => {
  const disabledStore = {
    get: () => ({
      enabled: false,
      executableOverride: '',
      extraArgs: '',
      env: {},
      autoApprove: true
    })
  }
  expect(
    reviewModel(
      { engineSettingsStore: disabledStore as never },
      { engine: 'claude', model: null, permissionMode: 'ask', reasoning: null }
    )
  ).toBeUndefined()

  let sawAbort = false
  let streamClosed = false
  const spy = vi
    .spyOn(ClaudeSdkAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      input.signal.addEventListener(
        'abort',
        () => {
          sawAbort = true
        },
        { once: true }
      )
      try {
        yield { type: 'tool_start', toolId: 't1', toolName: 'Bash', input: {} }
        yield { type: 'message_delta', text: 'never' }
      } finally {
        streamClosed = true
      }
    })
  try {
    const enabledStore = {
      get: () => ({
        enabled: true,
        executableOverride: '',
        extraArgs: '',
        env: {},
        autoApprove: true
      })
    }
    expect(
      reviewModel(
        { engineSettingsStore: enabledStore as never },
        { engine: 'antigravity', model: null, permissionMode: 'ask', reasoning: null }
      )
    ).toBeUndefined()
    const run = reviewModel(
      { engineSettingsStore: enabledStore as never },
      { engine: 'claude', model: null, permissionMode: 'ask', reasoning: null }
    )
    expect(run).toBeDefined()
    await expect(run!('review', new AbortController().signal)).rejects.toThrow('Review interrupted')
    expect(spy.mock.calls[0]![0].inferenceOnly).toBe(true)
    expect(spy.mock.calls[0]![0].extraArgs).toBeUndefined()
    expect(sawAbort).toBe(true)
    expect(streamClosed).toBe(true)
  } finally {
    spy.mockRestore()
  }
})
