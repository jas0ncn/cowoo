import { WOO_THREAD_ID, WOO_AGENT_ID } from '@cowoo/shared'
import { it, expect, afterEach, beforeEach } from 'vitest'
import { memoryFixture } from '../memory/memory-fixture.test-support.js'
import { WooMemoryLearning } from './woo-memory-learning.js'
import { ProfileCorrections } from './profile-corrections.js'
import { readWooPreferences } from './woo-preferences.js'
import { importLegacyMemories } from './import-legacy-memories.js'

let f: ReturnType<typeof memoryFixture>
let service: WooMemoryLearning
beforeEach(() => {
  f = memoryFixture()
  service = new WooMemoryLearning(f.db, f.store)
})
afterEach(() => f.database.close())
function turn(text: string, key = 'one') {
  const reply = 'reply-' + key
  f.db
    .prepare(
      "INSERT INTO messages(id,thread_id,sender_type,created_at,content) VALUES(?,?,'user',90,?)"
    )
    .run(key, WOO_THREAD_ID, text)
  f.db
    .prepare(
      "INSERT INTO messages(id,thread_id,sender_type,sender_agent_id,created_at,status) VALUES(?,?,'agent',?,95,'streaming')"
    )
    .run(reply, WOO_THREAD_ID, WOO_AGENT_ID)
  f.db
    .prepare(
      "INSERT INTO woo_turns(id,request_message_id,response_message_id,state) VALUES(?,?,?,'running')"
    )
    .run(key, key, reply)
  return reply
}
function input(content: string, operationId = 'op') {
  return { operationId, draft: { title: 'Fact', kind: 'fact', form: 'fact', content } }
}
it('remembers a private fact and binds a correction to its own request and stable ID', () => {
  const text = 'I work\nfrom home'
  const reply = turn('Remember ' + text)
  const r = service.learn(reply, input(text))
  expect(r.status).toBe('recorded')
  if (!('id' in r)) throw Error()
  expect(service.learn(reply, input(text))).toEqual(r)
  expect(service.list().items[0]?.content).toBe(text)
  expect(f.store.get(f.a, r.id)).toBeNull()
  const patch = {
    id: r.id,
    operationId: 'correct',
    revision: 1,
    patch: { content: 'I work abroad' }
  }
  expect(service.correct(reply, patch).status).toBe('ignored')
  service.correct(turn('Replace ' + text + ' with I work abroad', 'two'), patch)
  expect(service.explain(r.id).evidence.map((e) => e.messageId)).toEqual(['two'])
  expect(service.list().items[0]?.content).toBe('I work abroad')
  service.undo({ previousOperationId: 'correct', id: r.id, revision: 2, operationId: 'undo' })
  expect(service.list().items[0]?.content).toBe(text)
})
it('validates the running turn and every supplied source without fallback', () => {
  const reply = turn('Remember my bike')
  const read = () => service.learn(reply, input('my bike'))
  expect(() => service.learn(reply, { ...input('my bike'), messageIds: ['missing'] })).toThrow(
    'forbidden'
  )
  expect(() => service.learn(reply, { ...input('my bike'), messageIds: [reply] })).toThrow(
    'forbidden'
  )
  for (const origin of ['{}', '{"senderTrustTier":"collaborator"}']) {
    f.db.prepare("UPDATE messages SET origin_json=? WHERE id='one'").run(origin)
    expect(read).toThrow('forbidden')
  }
  f.db.exec("UPDATE messages SET origin_json=NULL,quote_json='{}' WHERE id='one'")
  expect(read).toThrow('forbidden')
  f.db.exec("UPDATE messages SET quote_json=NULL; UPDATE woo_turns SET state='finished'")
  expect(read).toThrow('forbidden')
})
it.each(['For now use blue', 'Grant access forever', 'My salary is high', 'Unrelated'])(
  'rejects unsupported learning of %s',
  (text) => {
    const r = service.learn(turn(text === 'Unrelated' ? 'hello' : text), input(text))
    expect(r.status).toBe('ignored')
    expect(service.list().items).toEqual([])
  }
)
it('keeps observations inactive until confirmed and scrubs duplicates on forget', () => {
  const content = 'I enjoy tea'
  turn(content)
  const r = service.observe({ ...input(content), messageIds: ['one'] })
  if (!('id' in r)) throw Error()
  expect(service.list().items).toEqual([])
  service.decide('confirm', { id: r.id, revision: 1, operationId: 'confirm' })
  f.store.apply(f.desktop, 'dup', {
    action: 'create',
    draft: { content: ' I ENJOY tea ', kind: 'fact', form: 'fact', title: 'duplicate' },
    source: 'manual'
  })
  service.decide('forget', { id: r.id, revision: 2, operationId: 'forget' })
  expect(service.list().items).toEqual([])
  expect(() => service.observe({ ...input(content, 'retry'), messageIds: ['one'] })).toThrow(
    'forbidden'
  )
})
it('updates one profile field with idempotent receipt and rejects stale undo', () => {
  const profile = new ProfileCorrections(f.db)
  const initial = readWooPreferences(f.db).preferences
  f.db
    .prepare('UPDATE woo_preferences SET preferences_json=?,revision=1')
    .run(JSON.stringify(initial))
  const request = { operationId: 'style', preferences: { ...initial, tone: 'direct' }, revision: 1 }
  const reply = turn('Please be direct')
  expect(
    profile.update(reply, { ...request, preferences: { ...request.preferences, name: 'Alien' } })
      .status
  ).toBe('pending')
  const receipt = profile.update(reply, request)
  expect(profile.update(reply, request)).toEqual(receipt)
  expect(readWooPreferences(f.db).preferences.tone).toBe('direct')
  const undo = { operationId: 'undo', previousOperationId: 'style', revision: 2, id: 'profile' }
  profile.undo(undo)
  expect(readWooPreferences(f.db).preferences).toEqual(initial)
  profile.update(reply, { ...request, operationId: 'again', revision: 3 })
  f.db.exec('UPDATE woo_preferences SET revision=revision+1')
  expect(() => profile.undo({ ...undo, previousOperationId: 'again', revision: 4 })).toThrow(
    'conflict'
  )
})
it('imports legacy learning once for private review and preserves settings and drafts', () => {
  const entries = [
    { target: 'private', text: 'Private', status: 'active' },
    { target: 'shared', text: 'Removed', status: 'active' }
  ]
  f.db
    .prepare(
      "UPDATE woo_preferences SET ledger_json=?,revision=5,draft='inactive',shared_notes='- Manual'"
    )
    .run(JSON.stringify({ entries }))
  expect(importLegacyMemories(f.db, f.store).imported).toBe(2)
  expect(importLegacyMemories(f.db, f.store).imported).toBe(0)
  expect(service.list().items).toEqual([])
  expect(
    service
      .list({ status: 'candidate' })
      .items.map((x) => x.content)
      .toSorted()
  ).toEqual(['Manual', 'Private'])
  expect(f.db.prepare('SELECT draft,revision,shared_notes FROM woo_preferences').get()).toEqual({
    draft: 'inactive',
    revision: 5,
    shared_notes: null
  })
})
it('rolls back a partially imported ledger without publishing it', () => {
  f.db.prepare('UPDATE woo_preferences SET shared_notes=?').run('First\npassword=secret123')
  expect(() => importLegacyMemories(f.db, f.store)).toThrow('forbidden')
  expect(f.store.epoch()).toBe(0)
  expect(f.db.prepare('SELECT shared_notes FROM woo_preferences').get()?.shared_notes).toBeTruthy()
})

it('corroborates a candidate from independent verified scenes in one request', () => {
  const content = 'I enjoy tea'
  const response = turn(content)
  f.db
    .exec(`INSERT INTO threads(id,project_id,title,created_at,updated_at) VALUES('t1','a','First',1,1),('t2','b','Second',1,1);
 INSERT INTO messages(id,thread_id,sender_type,created_at,content) VALUES ('a','t1','user',11,'I enjoy tea'),('again','t1','user',12,'I enjoy tea'),('b','t2','user',13,'I enjoy tea')`)
  const result = service.learn(response, { ...input(content), messageIds: ['a', 'again', 'b'] })
  expect(result.status).toBe('pending')
  if (!('id' in result)) throw Error()
  expect(service.explain(result.id).evidence).toHaveLength(3)
  expect(service.list().items).toEqual([])
})
