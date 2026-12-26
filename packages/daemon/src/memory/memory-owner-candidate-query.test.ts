import { expect, it } from 'vitest'
import { memoryFixture } from './memory-fixture.test-support.js'
import { collectOwnerCandidates } from './memory-owner-candidate-query.js'

it('filters archived authors before the candidate limit and agrees with Woo owner lookup', () => {
  const f = memoryFixture()
  try {
    const { store, db } = f
    const author = { role: 'desktop', subject: { ownerType: 'agent', ownerId: 'local' } } as const
    const draft = {
      kind: 'knowledge',
      form: 'note',
      title: 'Plan',
      content: 'alpha',
      projectId: 'a'
    } as const
    const visible = store.apply(f.desktop, 'visible', { action: 'create', draft, source: 'manual' })
    for (let i = 0; i < 256; i++) {
      const { id } = store.apply(author, 'note' + i, {
        action: 'create',
        draft: { ...draft, title: 'Alpha' },
        source: 'manual'
      })
      store.apply(author, 'grant' + i, {
        action: 'grant',
        target: { audience: 'project', projectId: 'a' },
        id,
        revision: 1
      })
    }
    db.exec("UPDATE agents SET archived_at=1 WHERE id='local'")
    const owner = { role: 'woo', allProjects: true } as const
    expect(store.get(f.woo, visible.id)).toBeNull()
    expect(store.get(owner, visible.id)?.id).toBe(visible.id)
    expect(store.search(owner, 'alpha').items.map((m) => m.id)).toEqual([visible.id])
    expect(collectOwnerCandidates(store, db, ['alpha'], 100).items.map((m) => m.id)).toEqual([
      visible.id
    ])
    db.exec("UPDATE projects SET archived_at=2 WHERE id='a'")
    expect(store.get(owner, visible.id)).toBeNull()
  } finally {
    f.database.close()
  }
})
