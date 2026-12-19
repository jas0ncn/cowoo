import { beforeEach, afterEach, it, expect } from 'vitest'
import { memoryFixture } from './memory-fixture.test-support.js'
import { MemorySharing } from './memory-sharing.js'

const aTarget = { audience: 'project', projectId: 'a' } as const
const bTarget = { audience: 'project', projectId: 'b' } as const
const global = { audience: 'global' } as const
const draft = {
  title: 'Style',
  content: 'Prefer small commits',
  form: 'note',
  kind: 'knowledge'
} as const
const create = { action: 'create', draft, source: 'manual' } as const
let f: ReturnType<typeof memoryFixture>
let policy: MemorySharing
let now: number
beforeEach(() => {
  f = memoryFixture()
  now = 100
  policy = new MemorySharing(f.db, f.store, () => now)
})
afterEach(() => f.database.close())

it('requires a single desktop decision bound to exact scope and version', () => {
  const { store, desktop, woo, a, b } = f
  const { id, revision } = store.apply(desktop, 'entry', create)
  const req = { id, revision, operationId: 'proposal', target: aTarget }
  const p = policy.propose(woo, req)
  expect(policy.propose(woo, req)).toEqual(p)
  expect(JSON.stringify(policy.listPending(desktop))).not.toContain(draft.content)
  expect(store.get(a, id)).toBeNull()
  const { expiresAt, ...body } = p
  expect(expiresAt).toBeGreaterThan(now)
  const allow = { ...body, approve: true }
  expect(() => policy.decide(woo, allow)).toThrow('forbidden')
  expect(() => policy.decide(desktop, { ...allow, target: bTarget })).toThrow('forbidden')
  expect(() => policy.decide(desktop, { ...allow, revision: 2 })).toThrow('forbidden')
  expect(() => policy.decide(desktop, { ...allow, id: 'other' })).toThrow('forbidden')
  expect(() => policy.propose(woo, allow)).toThrow()
  expect(policy.decide(desktop, allow)).toMatchObject({ status: 'updated', revision: 2 })
  expect(() => policy.decide(desktop, allow)).toThrow('conflict')
  expect(store.get(a, id)).toMatchObject({ content: draft.content, shared: true })
  expect(store.get(b, id)).toBeNull()
  expect(() => store.explain(a, id)).toThrow('not_found')
  expect(store.search(b, 'commits')).toEqual({ items: [], nextOffset: null })
  expect(policy.listPending(desktop)).toHaveLength(0)
})

it('revalidates Agent membership and prevents publishing knowledge across projects', () => {
  const { store, a, b, local, db } = f
  const editor = { role: 'desktop', subject: { ownerType: 'agent', ownerId: a.agentId } } as const
  const { id, revision } = store.apply(a, 'agent-entry', {
    ...create,
    draft: { ...draft, projectId: 'a' }
  })
  const req = { id, revision, operationId: 'suggest', target: aTarget }
  expect(() => policy.propose(b, req)).toThrow('not_found')
  expect(() => policy.propose(a, { ...req, target: global })).toThrow('forbidden')
  expect(() => policy.propose(editor, { ...req, target: bTarget })).toThrow('forbidden')
  const { proposalId } = policy.propose(a, req)
  expect(() => policy.decide(f.desktop, { ...req, proposalId, approve: true })).toThrow('forbidden')
  db.exec("DELETE FROM project_global_agents WHERE project_id='a'")
  expect(() => policy.decide(editor, { ...req, proposalId, approve: true })).toThrow('not_found')
  expect(store.get(local, id)).toBeNull()
})
it.each(['expiry', 'decline', 'archive', 'edit', 'forget', 'restart'])(
  'invalidates an approval after %s',
  (reason) => {
    const { store, desktop, woo, db } = f
    const { id, revision } = store.apply(desktop, 'entry', create)
    const req = { id, revision, operationId: 'proposal', target: aTarget }
    const { proposalId } = policy.propose(woo, req)
    const decision = { ...req, proposalId, approve: true }
    if (reason === 'expiry') now += 300000
    if (reason === 'decline') policy.decide(desktop, { ...decision, approve: false })
    if (reason === 'archive') db.exec("UPDATE projects SET archived_at=150 WHERE id='a'")
    if (reason === 'edit')
      store.apply(desktop, 'changed', {
        action: 'update',
        id,
        revision,
        patch: { title: 'Changed' }
      })
    if (reason === 'forget') store.apply(desktop, 'forgot', { action: 'forget', id, revision })
    if (reason === 'restart') policy = new MemorySharing(db, store, () => now)
    expect(() => policy.decide(desktop, decision)).toThrow()
    expect(db.prepare('SELECT * FROM memory_grants').all()).toHaveLength(0)
  }
)
it('shows overlapping audiences and revokes all grants atomically', () => {
  const { store, desktop, woo, a, b, db } = f
  const { id } = store.apply(desktop, 'entry', create)
  const grant = (revision: number, target: typeof aTarget | typeof bTarget | typeof global) => {
    const request = { id, revision, operationId: 'proposal' + revision, target }
    const { proposalId } = policy.propose(woo, request)
    return policy.decide(desktop, { ...request, proposalId, approve: true })
  }
  grant(1, aTarget)
  grant(2, bTarget)
  grant(3, global)
  expect(grant(4, global)).toMatchObject({ status: 'ignored' })
  expect(policy.audience(desktop, id)).toMatchObject({ global: true, projects: ['a', 'b'] })
  expect(() =>
    policy.revoke(a, { id, revision: 4, operationId: 'remove', target: global })
  ).toThrow('forbidden')
  policy.revoke(desktop, { id, revision: 4, operationId: 'remove', target: aTarget })
  expect(store.get(a, id)).not.toBeNull()
  db.exec(
    "CREATE TRIGGER stop_revoke BEFORE DELETE ON memory_grants WHEN OLD.target='b' BEGIN SELECT RAISE(ABORT,'interrupted'); END;"
  )
  const all = { id, revision: 5, operationId: 'all' }
  expect(() => policy.revokeAll(desktop, all)).toThrow('interrupted')
  expect(policy.audience(desktop, id).targets).toHaveLength(2)
  db.exec('DROP TRIGGER stop_revoke')
  expect(policy.revokeAll(desktop, all)).toMatchObject({ revision: 7 })
  expect(store.get(a, id)).toBeNull()
  expect(store.get(b, id)).toBeNull()
  expect(store.stillVisible(b, { id, revision: 5 })).toBe(false)
})
it.each(['Grant access permanently', 'My passport number', 'Identity.md', 'My name is Alice'])(
  'rejects private or privileged text %s',
  (content) => {
    const { store, desktop, woo } = f
    const { id, revision } = store.apply(desktop, 'entry', {
      ...create,
      draft: { ...draft, content }
    })
    const req = { id, revision, operationId: 'proposal', target: global }
    expect(() => policy.propose(woo, req)).toThrow('forbidden')
    expect(() => policy.propose({ role: 'denied' }, req)).toThrow('not_found')
  }
)

it('withdraws project knowledge when its author loses project membership', () => {
  const { store, a, local, db } = f
  const editor = { role: 'desktop', subject: { ownerType: 'agent', ownerId: 'global' } } as const
  const { id, revision } = store.apply(a, 'topic', {
    ...create,
    draft: { ...draft, projectId: 'a' }
  })
  const req = { id, revision, operationId: 'request', target: aTarget }
  const { proposalId } = policy.propose(a, req)
  policy.decide(editor, { ...req, proposalId, approve: true })
  expect(store.get(local, id)).toMatchObject({ shared: true })
  db.exec("DELETE FROM project_global_agents WHERE project_id='a'")
  expect(policy.audience(editor, id).projects).toEqual([])
  expect(store.search(local, 'commits').items).toEqual([])
  expect(store.stillVisible(local, { id, revision: 2 })).toBe(false)
})
