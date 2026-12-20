import { WOO_THREAD_ID } from '@cowoo/shared'
import { it, expect, beforeEach, afterEach } from 'vitest'
import { memoryFixture } from '../memory/memory-fixture.test-support.js'
import { CandidateObservations } from './candidate-observations.js'
import { WooMemoryLearning } from './woo-memory-learning.js'

let f: ReturnType<typeof memoryFixture>,
  learning: WooMemoryLearning,
  observations: CandidateObservations
let now = 100
beforeEach(() => {
  f = memoryFixture()
  f.db.exec(
    "INSERT INTO threads(id,project_id,title,created_at,updated_at) VALUES ('one','a','A',1,1),('two','b','B',1,1)"
  )
  now = 100
  learning = new WooMemoryLearning(f.db, f.store, () => now)
  observations = new CandidateObservations(f.db, f.store, learning, () => now)
})
afterEach(() => f.database.close())
function change(id: string, threadId: string, text = 'I enjoy tea', at = 10) {
  f.db
    .prepare(
      "INSERT INTO messages(id,thread_id,sender_type,created_at,content) VALUES(?,?,'user',?,?)"
    )
    .run(id, threadId, at, text)
  return {
    ref: id,
    projectId: threadId === 'two' ? 'b' : 'a',
    detail: { kind: 'message', messageId: id, senderType: 'user' }
  }
}
it('requires independent episodes and preserves polarity, conditions and suppression across retries', () => {
  const changes = [
    change('a', 'one'),
    change('b', 'one'),
    change('c', 'one'),
    change('d', 'two', 'I enjoy tea at home'),
    change('e', 'two', 'I avoid tea')
  ]
  observations.review(changes)
  observations.review(changes)
  expect(observations.suggestions(10, 0).items).toEqual([])
  const items = learning.list({ status: 'candidate' }).items
  expect(items).toHaveLength(3)
  expect(items.every((i) => i.revision === 1)).toBe(true)
  const item = items.find((i) => i.content === 'I enjoy tea')!
  learning.decide('dismiss', { id: item.id, revision: 1, operationId: 'dismiss' })
  new CandidateObservations(f.db, f.store, new WooMemoryLearning(f.db, f.store), () => now).review(
    changes
  )
  expect(learning.list({ status: 'candidate' }).items).toHaveLength(2)
  now += 91 * 86400000
  f.at(now)
  observations.review([])
  expect(learning.list({ status: 'candidate' }).items).toEqual([])
})
it('surfaces one suggestion after three Woo days, without activation', () => {
  for (const day of [0, 1, 2]) {
    const id = 'day' + day
    change(id, WOO_THREAD_ID, 'I enjoy tea', day * 86400000 + 10)
    learning.observe({
      draft: { kind: 'preference', form: 'fact', title: 'Preference', content: 'I enjoy tea' },
      messageIds: [id],
      operationId: id
    })
    expect(observations.suggestions(10, 0).items).toHaveLength(day === 2 ? 1 : 0)
  }
  expect(learning.list().items).toEqual([])
})
it('rejects quoted, external, sensitive, temporary and permission signals', () => {
  const changes = [
    'I enjoy tea',
    'I enjoy tea',
    'I prefer full access',
    'I prefer my salary private',
    'I prefer tea today',
    'I prefer tea by Friday',
    '> I enjoy tea'
  ].map((t, i) => change('m' + i, 'one', t))
  f.db.exec(
    `UPDATE messages SET quote_json='{}' WHERE id='m0'; UPDATE messages SET origin_json='{}' WHERE id='m1'`
  )
  observations.review(changes)
  expect(learning.list({ status: 'candidate' }).items).toEqual([])
})
