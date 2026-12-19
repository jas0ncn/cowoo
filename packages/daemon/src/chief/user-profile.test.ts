import { CowooDatabase } from '../db/cowoo-database.js'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveCowooPaths, userProfileDir } from '../paths/cowoo-paths.js'
import { importOwnerProfile } from './import-owner-profile.js'
import { FollowUpsStore } from './follow-ups-store.js'
import { ProfileAccessError, type ProfileActor } from './profile-file-access.js'
import { ProfileLearningLedger, type PreferenceCandidate } from './profile-learning-ledger.js'
import { formatUserProfileSection } from './user-profile-injection.js'
import { measureUserProfile } from './user-profile-limits.js'
import { UserProfileStore } from './user-profile-store.js'

const owner: ProfileActor = { kind: 'owner' }
const chief: ProfileActor = { kind: 'chief' }
const roots: string[] = []
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-profile-'))
  roots.push(root)
  const paths = resolveCowooPaths(root)
  const profile = new UserProfileStore(new CowooDatabase(':memory:').db)
  return {
    paths,
    profile,
    ledger: new ProfileLearningLedger(paths, profile),
    followUps: new FollowUpsStore(paths)
  }
}
const lines = (n: number) => Array.from({ length: n }, (_, i) => `- line ${i}`).join('\n')

describe('Shared profile limits', () => {
  it('measures 40/60/61 lines and the 4000 code point cap', () => {
    expect(measureUserProfile(lines(39)).needsCompaction).toBe(false)
    expect(measureUserProfile(lines(40)).needsCompaction).toBe(true)
    expect(measureUserProfile(`${lines(60)}\n`).overLimit).toBe(false)
    expect(measureUserProfile(lines(61))).toMatchObject({ overLimit: true, reason: 'lines' })
    expect(measureUserProfile('😀'.repeat(4000)).overLimit).toBe(false)
    expect(measureUserProfile('😀'.repeat(4001))).toMatchObject({
      overLimit: true,
      reason: 'chars'
    })
    expect(measureUserProfile('a\r\nb\r\n').lines).toBe(2)
  })

  it('keeps the last valid version when an owner edit is over the limit', async () => {
    const { profile } = setup()
    await profile.write(owner, '- short')
    expect((await profile.write(owner, lines(61))).status).toBe('draft')
    expect((await profile.readEffective({ kind: 'agent' }))?.content).toBe('- short')
    expect(await profile.readDraft(owner)).toBe(lines(61))
    expect((await profile.write(chief, 'x'.repeat(4001))).status).toBe('needs_compaction')
  })

  it('falls back to last valid when USER.md was hand-edited over the limit', async () => {
    const { paths, profile } = setup()
    mkdirSync(userProfileDir(paths), { recursive: true })
    writeFileSync(join(userProfileDir(paths), '.USER.last-valid.md'), '- good')
    writeFileSync(join(userProfileDir(paths), 'USER.md'), lines(70))
    await importOwnerProfile(profile.db, paths)
    expect((await profile.readEffective(chief))?.content).toBe('- good')
    expect(await profile.readDraft(owner)).toBe(lines(70))
    await profile.write(owner, '- new')
    await importOwnerProfile(profile.db, paths)
    expect((await profile.readEffective(chief))?.content).toBe('- new')
    expect(await profile.readDraft(owner)).toBeNull()
  })

  it('detects version conflicts and rejects credentials', async () => {
    const { profile } = setup()
    const saved = await profile.write(owner, '- a')
    await profile.write(owner, '- b')
    if (saved.status !== 'saved') throw new Error('expected saved')
    expect((await profile.write(chief, '- c', { expectedVersion: saved.version })).status).toBe(
      'conflict'
    )
    expect((await profile.write(owner, 'api_key: abcdef123456')).status).toBe('rejected')
  })

  it('serializes concurrent updates without losing lines', async () => {
    const { profile } = setup()
    await Promise.all(
      Array.from({ length: 10 }, (_, i) => profile.update(chief, (c) => `${c}- item ${i}\n`))
    )
    expect((await profile.readEffective(chief))?.measure.lines).toBe(10)
  })
})

describe('access and injection', () => {
  it('ordinary agents read only; collaborators get nothing', async () => {
    const { profile, followUps } = setup()
    const agent: ProfileActor = { kind: 'agent' }
    const collaborator: ProfileActor = { kind: 'collaborator' }
    await profile.write(owner, '- p')
    expect((await profile.readEffective(agent))?.content).toBe('- p')
    await expect(profile.write(agent, 'x')).rejects.toThrow(ProfileAccessError)
    await expect(profile.readEffective(collaborator)).rejects.toThrow(ProfileAccessError)
    await expect(followUps.read(agent)).rejects.toThrow(ProfileAccessError)
  })

  it('injects the whole file for owner sessions only', async () => {
    const { profile } = setup()
    await profile.write(owner, lines(55))
    const snap = await profile.readEffective(owner)
    const section = formatUserProfileSection(snap, 'owner-session')
    expect(section).toContain('- line 54')
    expect(formatUserProfileSection(snap, 'collaborator-session')).toBeNull()
  })
})

describe('FOLLOW_UPS.md', () => {
  it('detects stale writes and keeps latest content', async () => {
    const { followUps } = setup()
    const first = await followUps.read(chief)
    await followUps.write(chief, '# A', first.version)
    const stale = await followUps.write(chief, '# B', first.version)
    expect(stale).toMatchObject({ status: 'conflict', current: { content: '# A' } })
    mkdirSync(join(roots[0]!), { recursive: true })
  })
})

const user = (ref: string, scene = 's1') => ({
  messageRef: ref,
  author: 'user' as const,
  sceneId: scene
})

const cand = (over: Partial<PreferenceCandidate> = {}): PreferenceCandidate => ({
  text: 'Report conclusions first',
  strength: 'explicit',
  oneOff: false,
  sensitive: false,
  evidence: [user('m1')],
  ...over
})

const inferredCandidate = (ref: string, scene: string) =>
  cand({ strength: 'inferred', evidence: [user(ref, scene)] })

describe('profile learning ledger', () => {
  it('records explicit preferences with sources; ignores one-off, forged and credential input', async () => {
    const { ledger, profile } = setup()
    expect((await ledger.learn(chief, cand())).status).toBe('recorded')
    expect((await profile.readEffective(chief))?.content).toContain('- Report conclusions first')
    expect(
      await ledger.learn(chief, cand({ text: 'demo only shipped', oneOff: true }))
    ).toMatchObject({ reason: 'one_off' })
    expect(
      await ledger.learn(
        chief,
        cand({
          text: 'auto publish',
          evidence: [{ messageRef: 'x', author: 'agent', sceneId: 's' }]
        })
      )
    ).toMatchObject({ reason: 'no_user_evidence' })
    expect(await ledger.learn(chief, cand({ text: 'token: abcdef123456' }))).toMatchObject({
      reason: 'credential'
    })
  })

  it('needs cross-scene repetition for inferred preferences', async () => {
    const { ledger } = setup()
    expect((await ledger.learn(chief, inferredCandidate('a', 's1'))).status).toBe('pending')
    expect((await ledger.learn(chief, inferredCandidate('b', 's1'))).status).toBe('pending')
    expect((await ledger.learn(chief, inferredCandidate('c', 's2'))).status).toBe('recorded')
  })

  it('keeps sensitive items private, out of shared notes', async () => {
    const { ledger, profile } = setup()
    const out = await ledger.learn(chief, cand({ text: 'Health detail', sensitive: true }))
    expect(out).toMatchObject({ status: 'recorded', entry: { target: 'private' } })
    expect(await profile.readEffective(chief)).toBeNull()
  })

  it('forgetting clears text and old evidence cannot resurrect it', async () => {
    const { ledger, profile } = setup()
    const out = await ledger.learn(chief, cand())
    if (out.status !== 'recorded') throw new Error('expected recorded')
    expect(await ledger.forget(owner, out.entry.id)).toBe(true)
    expect((await profile.readEffective(chief))?.content ?? '').not.toContain('conclusions')
    const entry = await ledger.explain(owner, out.entry.id)
    expect(entry).toMatchObject({ status: 'forgotten', text: '', evidenceRefs: [] })
    expect(await ledger.learn(chief, cand())).toMatchObject({ reason: 'blocked_evidence' })
    expect(
      (
        await ledger.learn(
          chief,
          cand({ evidence: [{ ...user('m2'), createdAt: Date.now() + 1000 }] })
        )
      ).status
    ).toBe('recorded')
  })

  it('correction rewrites the line and blocks the superseded evidence', async () => {
    const { ledger, profile } = setup()
    const out = await ledger.learn(chief, cand())
    if (out.status !== 'recorded') throw new Error('expected recorded')
    const result = await ledger.correct(owner, out.entry.id, 'Report conclusions and risks first')
    const fixed = result.status === 'corrected' ? result.entry : null
    expect(fixed?.supersedes).toBe(out.entry.id)
    const content = (await profile.readEffective(chief))?.content ?? ''
    expect(content).toContain('conclusions and risks first')
    expect(content).not.toContain('- Report conclusions first')
    expect(await ledger.learn(chief, cand())).toMatchObject({ reason: 'blocked_evidence' })
  })

  it('denies ordinary agents', async () => {
    const { ledger } = setup()
    await expect(ledger.learn({ kind: 'agent' }, cand())).rejects.toThrow(ProfileAccessError)
  })
})

const datedUser = (ref: string, scene: string, at = Date.now()) => ({
  messageRef: ref,
  author: 'user' as const,
  sceneId: scene,
  createdAt: at
})

describe('ledger boundaries', () => {
  const base = { text: 'Short', strength: 'explicit' as const, oneOff: false, sensitive: false }

  it('does not report a correction that exceeds the shared profile limit', async () => {
    const { ledger, profile } = setup()
    const out = await ledger.learn(chief, { ...base, evidence: [datedUser('m1', 's1')] })
    if (out.status !== 'recorded') throw new Error('expected recorded')
    const result = await ledger.correct(owner, out.entry.id, 'x'.repeat(4100))
    expect(result.status).toBe('profile_unwritable')
    expect((await profile.readEffective(chief))?.content).toContain('- Short')
    expect((await ledger.explain(owner, out.entry.id))?.status).toBe('active')
  })

  it('blocked pending evidence no longer counts toward inferred repetition', async () => {
    const { ledger } = setup()
    const inferred = (ref: string, scene: string) => ({
      ...base,
      text: 'Pref P',
      strength: 'inferred' as const,
      evidence: [datedUser(ref, scene)]
    })
    // Evidence a1 (scene s1) is pending, then blocked via a corrected/forgotten explicit entry.
    expect((await ledger.learn(chief, inferred('a1', 's1'))).status).toBe('pending')
    const explicit = await ledger.learn(chief, {
      ...base,
      text: 'Other',
      evidence: [datedUser('a1', 's1')]
    })
    if (explicit.status !== 'recorded') throw new Error('expected recorded')
    await ledger.forget(owner, explicit.entry.id) // blocks a1
    // a2 from a new scene would have made 2 messages / 2 scenes with a1; a1 must no longer count.
    expect((await ledger.learn(chief, inferred('a2', 's2'))).status).toBe('pending')
    expect((await ledger.learn(chief, inferred('a3', 's3'))).status).toBe('recorded')
  })
})
