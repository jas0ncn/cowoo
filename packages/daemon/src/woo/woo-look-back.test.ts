import { Hono } from 'hono'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { memoryFixture } from '../memory/memory-fixture.test-support.js'
import { buildMemoryContext } from '../memory/memory-context-builder.js'
import { registerWooPreferences } from '../server/daemon-woo-preferences.js'
import { CandidateObservations } from './candidate-observations.js'
import { WooMemoryLearning } from './woo-memory-learning.js'
import { initializeWoo, lookBackChoice } from './woo-look-back.js'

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
  registerWooPreferences(app, f.db, undefined, observations)
  const review = vi.spyOn(observations, 'review')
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
      i === 4 ? 'global' : 'local',
      i < 3 ? 'I prefer short reviews' : 'I like long reviews',
      i === 5 ? '{"senderTrustTier":"collaborator"}' : null
    )
  }
  const review = vi.spyOn(observations, 'review').mockImplementationOnce(() => {
    throw Error('interrupted')
  })
  await expect(initializeWoo(db, observations, true, roles)).rejects.toThrow('interrupted')
  expect(lookBackChoice(db)).toBeNull()
  expect(await initializeWoo(db, observations, true, roles)).toBe(true)
  expect(await initializeWoo(db, observations, false)).toBe(true)
  expect(review).toHaveBeenCalledTimes(2)
  expect(store.list(desktop, { status: 'candidate' }).items).toHaveLength(1)
  expect(observations.suggestions(5, 0).items[0]?.content).toBe('I prefer short reviews')
  expect(store.list(desktop).items).toHaveLength(0)
})

it('recalls a shared historical note only while its original grant and revision remain valid', async () => {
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
      taskText: 'Hello',
      now: 100
    })
  expect((await build()).section).toBeNull()
  await initializeWoo(db, observations, true)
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

it('honors a decline while identity reads are pending and skips all future reads', async () => {
  const roles = { readIdentity: vi.fn(async () => 'Design') }
  const pending = initializeWoo(f.db, observations, true, roles)
  expect(await initializeWoo(f.db, observations, false)).toBe(false)
  expect(await pending).toBe(false)
  roles.readIdentity.mockClear()
  expect(await initializeWoo(f.db, observations, true, roles)).toBe(false)
  expect(roles.readIdentity).not.toHaveBeenCalled()
})
