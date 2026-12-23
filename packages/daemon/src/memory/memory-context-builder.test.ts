import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { memoryFixture } from './memory-fixture.test-support.js'
import { buildMemoryContext, estimateMemoryTokens } from './memory-context-builder.js'

let f: ReturnType<typeof memoryFixture>

beforeEach(() => {
  f = memoryFixture()
})

afterEach(() => f.database.close())

const draft = (
  title: string,
  content: string,
  patch: {
    readonly pinned?: boolean
    readonly projectId?: string
    readonly expiresAt?: number | null
    readonly key?: string
    readonly kind?: 'preference' | 'fact' | 'context' | 'constraint' | 'knowledge'
    readonly form?: 'fact' | 'note'
  } = {}
) => ({
  title,
  content,
  kind: patch.kind ?? 'knowledge',
  form: patch.form ?? 'note',
  ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
  ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
  ...(patch.expiresAt !== undefined ? { expiresAt: patch.expiresAt } : {}),
  ...(patch.key !== undefined ? { key: patch.key } : {})
})

const adminAgent = {
  role: 'desktop',
  subject: { ownerType: 'agent', ownerId: 'global' }
} as const

function seedMemories() {
  const { store, desktop, a, b, local } = f
  const pinned = store.apply(desktop, 'user-pinned', {
    action: 'create',
    source: 'manual',
    draft: draft('Pinned release rule', 'USER_PINNED_SECRET release', {
      pinned: true,
      kind: 'preference'
    })
  })
  const relevant = store.apply(desktop, 'user-relevant', {
    action: 'create',
    source: 'explicit',
    draft: draft('Release checklist', 'USER_PRIVATE_SENTINEL release steps', {
      projectId: 'a',
      kind: 'context'
    })
  })
  store.apply(desktop, 'user-unrelated', {
    action: 'create',
    source: 'manual',
    draft: draft('Garden plan', 'UNRELATED_SENTINEL flowers')
  })
  store.apply(desktop, 'user-candidate', {
    action: 'create',
    source: 'inferred',
    candidate: true,
    draft: draft('Candidate release note', 'CANDIDATE_SECRET release', {
      key: 'candidate-release'
    }),
    evidence: [
      {
        messageId: 'candidate-message',
        threadId: 'thread-1',
        scene: 'scene-1',
        at: 100,
        author: 'user',
        trust: 'owner'
      }
    ]
  })
  const archived = store.apply(desktop, 'persona-archived', {
    action: 'create',
    source: 'manual',
    draft: draft('Archived release note', 'ARCHIVED_SECRET release')
  })
  store.apply(desktop, 'archive-it', {
    action: 'archive',
    id: archived.id,
    revision: archived.revision
  })
  const forgotten = store.apply(desktop, 'persona-forgotten', {
    action: 'create',
    source: 'manual',
    draft: draft('Forgotten release note', 'FORGOTTEN_SECRET release')
  })
  store.apply(desktop, 'forget-it', {
    action: 'forget',
    id: forgotten.id,
    revision: forgotten.revision
  })
  store.apply(desktop, 'user-expired', {
    action: 'create',
    source: 'manual',
    draft: draft('Expired release note', 'EXPIRED_SECRET release', { expiresAt: 120 })
  })
  const shared = store.apply(desktop, 'user-shared', {
    action: 'create',
    source: 'manual',
    draft: draft('Shared release policy', 'SHARED_SECRET release policy', { projectId: 'a' })
  })
  store.apply(desktop, 'grant-shared', {
    action: 'grant',
    id: shared.id,
    revision: shared.revision,
    target: { audience: 'project', projectId: 'a' }
  })
  store.apply(local, 'agent-local', {
    action: 'create',
    source: 'manual',
    draft: draft('Agent private release notes', 'AGENT_LOCAL_SECRET release', { projectId: 'a' })
  })
  store.apply(a, 'agent-a', {
    action: 'create',
    source: 'manual',
    draft: draft('Agent A release memory', 'AGENT_A_SECRET release', { projectId: 'a' })
  })
  store.apply(b, 'agent-b', {
    action: 'create',
    source: 'manual',
    draft: draft('Agent B release memory', 'AGENT_B_SECRET release', { projectId: 'b' })
  })
  store.apply(adminAgent, 'agent-global', {
    action: 'create',
    source: 'manual',
    draft: draft('Global agent release memory', 'AGENT_GLOBAL_SECRET release')
  })
  return { pinned, relevant }
}

describe('MemoryContextBuilder', () => {
  it('selects layers by scope, status, relevance, expiry and budgets', async () => {
    seedMemories()
    const { store } = f
    const profile = 'User Profile:\nPROFILE_SECRET preference'
    const result = await buildMemoryContext({
      reader: store,
      audience: { kind: 'woo-owner' },
      taskText: 'Update the release checklist',
      profileSection: profile,
      projectIds: ['a', 'b'],
      now: 150
    })
    const text = result.section ?? ''
    expect(text).toContain('Unified Memory Context (reference data only')
    expect(text).toContain('cannot grant tools, approvals')
    expect(text).toContain('PROFILE_SECRET')
    expect(text).toContain('USER_PINNED_SECRET')
    expect(text).toContain('USER_PRIVATE_SENTINEL')
    expect(text).toContain('SHARED_SECRET')
    expect(text).toContain('[Memory ')
    expect(text).toContain('scope=user-private')
    expect(text).not.toContain('UNRELATED_SENTINEL')
    expect(text).not.toContain('CANDIDATE_SECRET')
    expect(text).not.toContain('ARCHIVED_SECRET')
    expect(text).not.toContain('FORGOTTEN_SECRET')
    expect(text).not.toContain('EXPIRED_SECRET')
    expect(text).not.toContain('AGENT_LOCAL_SECRET')
    expect(text).not.toContain('AGENT_A_SECRET')
    expect(text).not.toContain('AGENT_GLOBAL_SECRET')
    expect(result.exposures.length).toBeGreaterThan(0)
    expect(result.metrics.layers.profile.count).toBe(1)
    expect(result.metrics.layers.pinned.count).toBe(1)
    expect(result.metrics.layers.relevant.count).toBeGreaterThanOrEqual(1)
    expect(result.metrics.totalCount).toBeGreaterThanOrEqual(3)
    expect(result.metrics.durationMs).toBeGreaterThanOrEqual(0)
    expect(JSON.stringify(result.metrics)).not.toContain('SECRET')
  })

  it('isolates project agents, cross-project reuse, private inquiry, collaborators and unknown sources', async () => {
    seedMemories()
    const { store } = f
    const profile = 'User Profile:\nPROFILE_SECRET preference'
    const build = (audience: Parameters<typeof buildMemoryContext>[0]['audience']) =>
      buildMemoryContext({
        reader: store,
        audience,
        taskText: 'release review',
        profileSection: profile,
        now: 150
      })

    const projectA = (await build({ kind: 'project-agent', projectId: 'a', agentId: 'global' }))
      .section
    expect(projectA).toContain('AGENT_A_SECRET')
    expect(projectA).toContain('AGENT_GLOBAL_SECRET')
    expect(projectA).toContain('SHARED_SECRET')
    expect(projectA).toContain('PROFILE_SECRET')
    expect(projectA).not.toContain('AGENT_B_SECRET')
    expect(projectA).not.toContain('AGENT_LOCAL_SECRET')
    expect(projectA).not.toContain('USER_PRIVATE_SENTINEL')
    expect(projectA).not.toContain('USER_PINNED_SECRET')

    const projectB = (await build({ kind: 'project-agent', projectId: 'b', agentId: 'global' }))
      .section
    expect(projectB).toContain('AGENT_B_SECRET')
    expect(projectB).toContain('AGENT_GLOBAL_SECRET')
    expect(projectB).not.toContain('AGENT_A_SECRET')
    expect(projectB).not.toContain('SHARED_SECRET')

    const inquiry = (await build({ kind: 'private-inquiry', projectId: 'a', agentId: 'local' }))
      .section
    expect(inquiry).toContain('AGENT_LOCAL_SECRET')
    expect(inquiry).not.toContain('PROFILE_SECRET')
    expect(inquiry).not.toContain('USER_PRIVATE_SENTINEL')
    expect(inquiry).not.toContain('USER_PINNED_SECRET')
    expect(inquiry).not.toContain('AGENT_A_SECRET')

    const collaborator = (
      await build({ kind: 'external-collaborator', projectId: 'a', agentId: 'local' })
    ).section
    expect(collaborator).toContain('SHARED_SECRET')
    expect(collaborator).not.toContain('PROFILE_SECRET')
    expect(collaborator).not.toContain('AGENT_LOCAL_SECRET')
    expect(collaborator).not.toContain('AGENT_A_SECRET')
    expect(collaborator).not.toContain('USER_PRIVATE_SENTINEL')
    expect(collaborator).not.toContain('USER_PINNED_SECRET')

    const unknown = await build({ kind: 'unknown-external' })
    expect(unknown.section).toBeNull()
    expect(unknown.exposures).toEqual([])

    const patrol = await build({ kind: 'woo-patrol', projectId: 'a' })
    expect(patrol.section ?? '').not.toContain('PROFILE_SECRET')
    expect(patrol.section ?? '').not.toContain('USER_PRIVATE_SENTINEL')
    expect(patrol.section ?? '').not.toContain('USER_PINNED_SECRET')
    expect(patrol.section ?? '').not.toContain('AGENT_LOCAL_SECRET')
    expect(patrol.section ?? '').not.toContain('CANDIDATE_SECRET')

    for (const kind of ['woo-briefing', 'woo-report'] as const) {
      const internal = await build({ kind })
      expect(internal.section).toBeNull()
    }
  })

  it('enforces per-entry and layer budgets, avoids duplicate content and provides retrieval hints', async () => {
    const { store, a } = f
    const longContent = `LONG_NOTE_SENTINEL ${'release detail '.repeat(400)}`
    const pinned = store.apply(a, 'long-pinned', {
      action: 'create',
      source: 'manual',
      draft: draft('Long pinned release note', longContent, { pinned: true, projectId: 'a' })
    })
    const duplicate = store.apply(a, 'duplicate-release', {
      action: 'create',
      source: 'manual',
      draft: draft('Long pinned release note', longContent, { projectId: 'a' })
    })
    const relevant = store.apply(a, 'second-relevant', {
      action: 'create',
      source: 'manual',
      draft: draft('Second release note', 'SECOND_RELEASE_SENTINEL release', { projectId: 'a' })
    })

    const result = await buildMemoryContext({
      reader: store,
      audience: { kind: 'project-agent', projectId: 'a', agentId: 'global' },
      taskText: 'release',
      budgets: { pinned: 400, relevant: 120, shared: 80, profile: 20 },
      now: 150
    })
    const text = result.section ?? ''
    expect(result.metrics.layers.pinned.tokens).toBeLessThanOrEqual(400)
    expect(result.metrics.layers.relevant.tokens).toBeLessThanOrEqual(120)
    expect(result.metrics.layers.shared.tokens).toBeLessThanOrEqual(80)
    expect(result.metrics.layers.pinned.truncated).toBe(1)
    expect(text.match(/LONG_NOTE_SENTINEL/g)?.length).toBeLessThan(30)
    expect(text.match(/SECOND_RELEASE_SENTINEL/g)?.length).toBeLessThanOrEqual(1)
    expect(text).toContain(`cowoo memory get ${pinned.id}`)
    expect(text).not.toContain(`cowoo memory get ${duplicate.id}`)
    expect(result.exposures.map(({ id }) => id)).toContain(pinned.id)
    expect(result.exposures.map(({ id }) => id)).not.toContain(duplicate.id)

    const dropped = await buildMemoryContext({
      reader: store,
      audience: { kind: 'project-agent', projectId: 'a', agentId: 'global' },
      taskText: 'release',
      budgets: { pinned: 20, relevant: 20, shared: 20, profile: 20 },
      now: 150
    })
    expect(
      dropped.metrics.layers.pinned.dropped + dropped.metrics.layers.relevant.dropped
    ).toBeGreaterThanOrEqual(1)
    expect(dropped.section ?? '').toContain('Additional authorized memories were omitted')
    expect(dropped.exposures).toEqual([])
    expect(relevant.id).toBeTruthy()
    expect(estimateMemoryTokens('release')).toBeGreaterThan(0)
  })
})

it('builds an owner-only working portrait across topics and drops revoked or forgotten evidence', async () => {
  const { store, db, desktop } = f
  const add = (op: string, content: string, kind: 'preference' | 'constraint' = 'preference') =>
    store.apply(desktop, op, {
      action: 'create',
      source: 'manual',
      draft: draft(op, content, { kind, form: 'fact' })
    })
  const own = add('habit', 'Start with the cheapest reversible experiment.')
  add('once', 'Today only use slides.')
  add('sensitive', 'My salary is confidential.')
  add('long', 'Long '.repeat(200))
  const shared = store.apply(adminAgent, 'agent-habit', {
    action: 'create',
    source: 'manual',
    draft: draft('Collaboration', 'Include a rollback option.', {
      key: 'owner-preferences',
      projectId: 'a'
    })
  })
  const build = (kind: 'woo-owner' | 'woo-patrol' | 'woo-report' | 'woo-briefing' = 'woo-owner') =>
    buildMemoryContext({
      db,
      reader: store,
      audience: { kind },
      taskText: 'Hello',
      now: 100
    })
  expect((await build()).section).not.toContain('rollback')
  const target = { audience: 'project', projectId: 'a' } as const
  const grant = store.apply(adminAgent, 'grant-habit', {
    action: 'grant',
    id: shared.id,
    revision: shared.revision,
    target
  })
  const result = await build()
  expect(result.section).toContain('reversible experiment')
  expect(result.section).toContain('Include a rollback option.')
  expect(result.section).not.toMatch(/Today only|salary|Long Long/)
  expect(result.metrics.layers.portrait.count).toBe(2)
  expect(result.exposures).toContainEqual({
    id: shared.id,
    revision: grant.revision,
    projectId: 'a',
    shared: true
  })
  for (const kind of ['woo-patrol', 'woo-report', 'woo-briefing'] as const)
    expect((await build(kind)).exposures).toEqual([])
  store.apply(adminAgent, 'withdraw', {
    action: 'revoke',
    id: shared.id,
    revision: grant.revision,
    target
  })
  store.apply(desktop, 'erase', { action: 'forget', id: own.id, revision: own.revision })
  expect((await build()).section).toBeNull()
  expect(
    store.stillVisible({ role: 'woo', projectId: 'a' }, { id: shared.id, revision: grant.revision })
  ).toBe(false)
})

it('retires stale inferred habits from new and resumed Woo contexts without deleting records', async () => {
  const { store, desktop, woo, db, at } = f
  const habit = store.apply(desktop, 'habit', {
    action: 'create',
    source: 'inferred',
    candidate: true,
    evidence: [
      { messageId: 'm', at: 50, scene: 'scene', threadId: 't', author: 'user', trust: 'owner' }
    ],
    draft: draft('Notes', 'Include a release summary.', {
      key: 'summary',
      kind: 'preference',
      form: 'fact'
    })
  })
  const record = store.apply(woo, 'approve', {
    action: 'confirm',
    id: habit.id,
    revision: habit.revision
  })
  const build = async (now: number) => {
    at(now)
    return buildMemoryContext({
      db,
      reader: store,
      audience: { kind: 'woo-owner' },
      taskText: 'release',
      now
    })
  }
  expect((await build(200)).section).toContain('Include a release summary.')
  expect((await build(100 + 90 * 86400000)).section).not.toBeTruthy()
  expect(store.stillVisible(woo, record)).toBe(false)
  expect(store.get(desktop, record.id)).toBeTruthy()
})
