import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { memoryFixture } from './memory-fixture.test-support.js'
import { localOwner } from './memory-reader.js'

const changed = vi.fn()
let f: ReturnType<typeof memoryFixture>
beforeEach(() => {
  changed.mockReset()
  f = memoryFixture(changed)
})
afterEach(() => f.database.close())
const draft = {
  title: 'Workflow',
  content: 'Release checklist',
  form: 'note',
  kind: 'knowledge'
} as const
const create = { action: 'create', source: 'manual', draft } as const
const evidence = (messageId: string, at: number) =>
  [{ messageId, at, scene: 'scene', threadId: 'thread', author: 'user', trust: 'owner' }] as const
const project = { audience: 'project', projectId: 'a' } as const

it('commits the import checkpoint, history, index and related writes together and emits once', async () => {
  const { db, store, desktop } = f
  const options = { importKey: 'legacy' }
  expect(() =>
    store.apply(desktop, 'once', create, {
      ...options,
      atomic(tx) {
        tx.exec('UPDATE woo_preferences SET revision=9')
        throw Error('interrupted')
      }
    })
  ).toThrow('interrupted')
  await Promise.resolve()
  expect(db.prepare('SELECT revision FROM woo_preferences').get()?.revision).toBe(0)
  expect(changed).not.toHaveBeenCalled()
  expect(store.imported(localOwner, 'legacy')).toBeNull()
  expect(store.search(desktop, 'release').items).toHaveLength(0)
  expect(store.epoch()).toBe(0)
  const r = store.apply(desktop, 'once', create, options)
  expect(store.apply(desktop, 'once', create, options)).toEqual(r)
  expect(store.imported(localOwner, 'legacy')).toBe(r.id)
  expect(() => store.apply(desktop, 'other', create, options)).toThrow('conflict')
  expect(() =>
    store.apply(desktop, 'once', { ...create, draft: { ...draft, title: 'different' } }, options)
  ).toThrow('conflict')
  expect(store.epoch()).toBe(1)
  await Promise.resolve()
  expect(changed).toHaveBeenCalledExactlyOnceWith({ kind: 'memories_changed' })
  const { id, revision } = r
  store.apply(desktop, 'forget', { action: 'forget', id, revision })
  expect(store.imported(localOwner, 'legacy')).toBe(id)
  expect(
    db.prepare("SELECT count(*) AS n FROM memory_fts WHERE memory_fts MATCH 'release'").get()?.n
  ).toBe(0)
})

it('isolates topic mappings across agents, projects and invalid remote callers', () => {
  const { store, a, b, local } = f
  for (const actor of [a, b, local]) {
    store.apply(actor, 'add', {
      ...create,
      draft: { ...draft, key: 'api', projectId: actor.projectId }
    })
    expect(store.list(actor, { key: 'api' }).items).toHaveLength(1)
  }
  expect(() =>
    store.apply(a, 'duplicate', { ...create, draft: { ...draft, key: 'api', projectId: 'a' } })
  ).toThrow('conflict')
  const id = store.list(a).items[0]!.id
  for (const actor of [b, local, { ...local, projectId: 'b' }, { role: 'denied' } as const]) {
    expect(store.get(actor, id)).toBeNull()
  }
  expect(store.search({ role: 'denied' }, 'release')).toEqual({ items: [], nextOffset: null })
  expect(() => store.apply(b, 'wrong', { action: 'forget', id, revision: 1 })).toThrow('forbidden')
})

it('filters before pagination, redacts shared reads and suspends grants on edits', () => {
  const { store, desktop, woo, a, b } = f
  const { id } = store.apply(desktop, 'create', {
    ...create,
    draft: { ...draft, key: 'hidden' },
    evidence: [...evidence('secret', 80)]
  })
  store.apply(desktop, 'approve', { action: 'grant', id, revision: 1, target: project })
  store.apply(desktop, 'hidden', { ...create, draft: { ...draft, pinned: true } })
  const page = store.search(a, 'Release', { limit: 1 })
  expect(page).toEqual({
    items: [{ ...draft, expiresAt: null, id, revision: 2, shared: true }],
    nextOffset: null
  })
  expect(store.get(b, id)).toBeNull()
  expect(store.list(a, { key: 'hidden' }).items).toEqual([])
  expect(() => store.explain(a, id)).toThrow('not_found')
  expect(store.explain(woo, id).evidence[0]?.messageId).toBe('secret')
  expect(() => store.apply(woo, 'stale', { action: 'forget', id, revision: 1 })).toThrow('conflict')
  expect(() =>
    store.apply(woo, 'share', { action: 'grant', id, revision: 2, target: project })
  ).toThrow('forbidden')
  store.apply(desktop, 'more', {
    action: 'grant',
    id,
    revision: 2,
    target: { audience: 'project', projectId: 'b' }
  })
  store.apply(desktop, 'remove', { action: 'revoke', id, revision: 3, target: project })
  expect(store.get(a, id)).toBeNull()
  expect(store.get(b, id)).not.toBeNull()
  store.apply(woo, 'edit', {
    action: 'update',
    id,
    revision: 4,
    patch: { content: 'New plan' },
    evidence: [...evidence('new', 90)]
  })
  expect(store.get(b, id)).toBeNull()
  expect(store.explain(woo, id).evidence.map((e) => e.messageId)).toEqual(['new'])
  expect(store.search(woo, 'release').items).toEqual([expect.objectContaining({ pinned: true })])
})

it('uses literal CJK substrings and handles FTS punctuation and expiry', () => {
  const { store, desktop, woo } = f
  const content = '\u9879\u76ee\u7ba1\u7406'
  const { id } = store.apply(desktop, 'cn', {
    ...create,
    draft: { ...draft, content, expiresAt: 101 }
  })
  expect(store.search(woo, content.slice(1, 3)).items).toHaveLength(1)
  expect(store.search(woo, '") OR * --').items).toEqual([])
  expect(store.search(woo, '***').items).toEqual([])
  f.at(101)
  expect(store.get(woo, id)).toBeNull()
  expect(store.search(woo, content).items).toHaveLength(0)
})

it('blocks old evidence after repeated deletion while allowing unrelated facts and fresh evidence', () => {
  const { store, woo } = f
  const learn = (op: string, at: number, ref = op, content = 'Concise') =>
    store.apply(woo, op, {
      ...create,
      source: 'explicit',
      draft: { ...draft, content },
      evidence: [...evidence(ref, at)]
    })
  const first = learn('first', 50)
  store.apply(woo, 'remove1', { action: 'forget', id: first.id, revision: 1 })
  f.at(200)
  const second = learn('second', 150)
  store.apply(woo, 'remove2', { action: 'forget', id: second.id, revision: 1 })
  f.at(300)
  expect(() => learn('retry', 175, 'unused', '  CONCISE ')).toThrow('forbidden')
  expect(() => learn('forged', 250, 'first')).toThrow('forbidden')
  expect(learn('other', 50, 'first', 'Unrelated').status).toBe('recorded')
  expect(learn('fresh', 250).status).toBe('recorded')
})

it('allows patrol to accumulate distinct evidence but never promote or publish', () => {
  const { store, woo, a } = f
  const patrol = { role: 'patrol' } as const
  const candidate = {
    ...create,
    source: 'inferred' as const,
    candidate: true,
    draft: { ...draft, key: 'reply' },
    evidence: [...evidence('one', 50)]
  }
  const { id } = store.apply(patrol, 'first', candidate)
  expect(store.get(a, id)).toBeNull()
  expect(store.list(woo).items).toEqual([])
  expect(store.list(woo, { status: 'candidate' }).items).toHaveLength(1)
  store.apply(patrol, 'second', {
    action: 'update',
    id,
    revision: 1,
    evidence: [...candidate.evidence, ...evidence('two', 80)]
  })
  expect(store.explain(woo, id).evidence).toHaveLength(2)
  expect(() => store.apply(patrol, 'confirm', { action: 'confirm', id, revision: 2 })).toThrow(
    'forbidden'
  )
  store.apply(woo, 'confirm', { action: 'confirm', id, revision: 2 })
  expect(store.search(woo, 'release').items).toHaveLength(1)
})

it('rechecks membership and expiry even when the event epoch has not advanced', () => {
  const { store, desktop, a, b, db } = f
  const { id } = store.apply(desktop, 'private', { ...create, draft: { ...draft, expiresAt: 120 } })
  const exposure = store.apply(desktop, 'grant', {
    action: 'grant',
    id,
    revision: 1,
    target: { audience: 'global' }
  })
  const before = store.epoch()
  expect(store.stillVisible(a, exposure)).toBe(true)
  db.prepare('DELETE FROM project_global_agents WHERE project_id=?').run('a')
  expect(store.stillVisible(a, exposure)).toBe(false)
  expect(store.stillVisible(b, exposure)).toBe(true)
  f.at(120)
  expect(store.stillVisible(b, exposure)).toBe(false)
  expect(store.epoch()).toBe(before)
})

it('keeps an archived Agent import separate from project-scoped topics and preserves markdown', () => {
  const { store, db, a } = f
  const editor = { role: 'desktop', subject: { ownerType: 'agent', ownerId: 'global' } } as const
  const content = '# Index\r\n\r\n'
  db.prepare('UPDATE agents SET archived_at=101 WHERE id=?').run('global')
  const { id } = store.apply(
    editor,
    'import-index',
    { ...create, draft: { ...draft, key: 'index', content, pinned: true } },
    { importKey: 'index' }
  )
  expect(store.get(a, id)).toBeNull()
  expect(store.list(editor, { key: 'index', projectId: null }).items[0]?.content).toBe(content)
  expect(store.list(editor, { key: 'index', projectId: 'a' }).items).toEqual([])
  db.prepare('UPDATE agents SET archived_at=NULL WHERE id=?').run('global')
  expect(store.get(a, id)?.content).toBe(content)
  store.apply(editor, 'edit-index', {
    action: 'update',
    id,
    revision: 1,
    patch: { content: 'Changed' }
  })
  store.apply(editor, 'rollback', { action: 'update', id, revision: 2, patch: { content } })
  expect(store.get(a, id)?.content).toBe(content)
})

it('refuses to confirm an older candidate after the same fact was forgotten', () => {
  const { store, woo, desktop } = f
  const pending = store.apply({ role: 'patrol' }, 'observe', {
    ...create,
    draft: { ...draft, key: 'suggestion' },
    candidate: true,
    source: 'inferred',
    evidence: [...evidence('earlier', 70)]
  })
  const { id } = store.apply(desktop, 'remember', create)
  store.apply(desktop, 'forget', { action: 'forget', id, revision: 1 })
  expect(() =>
    store.apply(woo, 'confirm', { action: 'confirm', id: pending.id, revision: 1 })
  ).toThrow('forbidden')
  expect(store.list(woo).items).toHaveLength(0)
})
