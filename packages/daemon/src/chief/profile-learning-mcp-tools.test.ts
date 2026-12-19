import { migrateWooPreferences } from '../db/migrate-woo-preferences.js'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { callProfileLearningTool, resolveOwnerEvidence } from './profile-learning-mcp-tools.js'
import { ProfileLearningLedger } from './profile-learning-ledger.js'
import { UserProfileStore } from './user-profile-store.js'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-learn-'))
  roots.push(root)
  const paths = resolveCowooPaths(root)
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at INTEGER)')
  migrateWooPreferences(db)
  const profile = new UserProfileStore(db)
  db.exec(
    `CREATE TABLE messages (id TEXT PRIMARY KEY, thread_id TEXT, sender_type TEXT, created_at INTEGER, origin_json TEXT)`
  )
  const add = (id: string, thread: string, type: string, at: number, tier?: string) =>
    db
      .prepare('INSERT INTO messages VALUES (?,?,?,?,?)')
      .run(id, thread, type, at, tier ? JSON.stringify({ senderTrustTier: tier }) : null)
  return { db, add, profile, ledger: new ProfileLearningLedger(paths, profile) }
}
const learn = (
  s: ReturnType<typeof setup>,
  ids: string[],
  text = 'Lead with conclusions',
  strength = 'explicit'
) =>
  callProfileLearningTool(s.db, s.ledger, 'chief_learn_preference', {
    text,
    strength,
    oneOff: false,
    sensitive: false,
    messageIds: ids
  })
const body = (r: { content: { text: string }[] } | undefined) => JSON.parse(r!.content[0]!.text)

describe('profile learning tools (production path)', () => {
  it('only owner-authored stored messages count as evidence', async () => {
    const s = setup()
    s.add('agent', 't1', 'agent', 1)
    s.add('collab', 't1', 'user', 1, 'collaborator')
    expect(resolveOwnerEvidence(s.db, ['agent', 'collab', 'missing']).map((e) => e.author)).toEqual(
      ['external', 'external', 'external']
    )
    expect(body(await learn(s, ['agent', 'collab', 'missing']))).toMatchObject({
      reason: 'no_user_evidence'
    })
    expect(await s.profile.readEffective({ kind: 'chief' })).toBeNull()
  })

  it('learns, explains sources, and forgets with old-evidence protection', async () => {
    const s = setup()
    s.add('m1', 't1', 'user', 100)
    const out = body(await learn(s, ['m1']))
    expect(out.status).toBe('recorded')
    const explained = body(
      await callProfileLearningTool(s.db, s.ledger, 'chief_explain_preference', {
        preferenceId: out.entry.id
      })
    )
    expect(explained.evidenceRefs).toEqual(['m1'])
    await callProfileLearningTool(s.db, s.ledger, 'chief_forget_preference', {
      preferenceId: out.entry.id
    })
    expect((await s.profile.readEffective({ kind: 'chief' }))?.content ?? '').not.toContain(
      'conclusions'
    )
    // Same message, and an older message in an old session, cannot resurrect it.
    expect(body(await learn(s, ['m1']))).toMatchObject({ reason: 'blocked_evidence' })
    s.add('old', 't0', 'user', 50)
    expect(body(await learn(s, ['old']))).toMatchObject({ reason: 'blocked_evidence' })
    // A genuinely newer owner message may teach it again.
    s.add('new', 't2', 'user', Date.now() + 1000)
    expect(body(await learn(s, ['new'])).status).toBe('recorded')
  })

  it('treats manual shared profile edits as deletion or correction', async () => {
    const s = setup()
    s.add('m1', 't1', 'user', 100)
    const out = body(await learn(s, ['m1']))
    await s.profile.write({ kind: 'owner' }, '# Work preferences\n')
    expect(await s.ledger.reconcile({ kind: 'chief' })).toBe(1)
    expect(await s.ledger.explain({ kind: 'chief' }, out.entry.id)).toMatchObject({
      status: 'forgotten',
      text: ''
    })
    expect(body(await learn(s, ['m1']))).toMatchObject({ reason: 'blocked_evidence' })
    s.add('old', 't0', 'user', 10)
    expect(body(await learn(s, ['old']))).toMatchObject({ reason: 'blocked_evidence' })
  })

  it('ignores unknown tools', async () => {
    const s = setup()
    expect(await callProfileLearningTool(s.db, s.ledger, 'other', {})).toBeUndefined()
  })
})
