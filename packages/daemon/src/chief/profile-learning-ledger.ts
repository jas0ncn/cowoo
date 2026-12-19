import { createHash, randomUUID } from 'node:crypto'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import {
  assertProfileAccess,
  containsCredential,
  withFileLock,
  type ProfileActor
} from './profile-file-access.js'
import type { UserProfileStore, UserProfileWriteResult } from './user-profile-store.js'

/** Reference to a message; only `author: 'user'` counts as evidence. */
export interface ProfileEvidence {
  readonly messageRef: string
  readonly author: 'user' | 'agent' | 'external' | 'web'
  readonly sceneId: string // thread or project the message came from
  readonly createdAt?: number // message time (ms); used to reject pre-deletion material
}

export type PreferenceStrength = 'explicit' | 'inferred'

export interface PreferenceCandidate {
  readonly text: string // one concise line, no leading "- "
  readonly strength: PreferenceStrength
  readonly oneOff: boolean
  readonly sensitive: boolean // identity, privacy, authorization, external commitments
  readonly evidence: readonly ProfileEvidence[]
}

export type PreferenceStatus = 'active' | 'forgotten'

export interface PreferenceEntry {
  readonly id: string
  readonly text: string // emptied once forgotten
  readonly target: 'shared' | 'private'
  readonly status: PreferenceStatus
  readonly evidenceRefs: readonly string[]
  readonly createdAt: string
  readonly correctedAt?: string
  readonly supersedes?: string
}

interface LedgerState {
  readonly entries: readonly PreferenceEntry[]
  // Hashes only: evidence of forgotten/corrected entries must not regenerate them.
  readonly blockedEvidence: readonly string[]
  // Hash of a deleted/superseded preference text + deletion time: older messages cannot re-teach it.
  readonly blockedTexts: readonly { readonly hash: string; readonly at: number }[]
  // Per-message items so blocked evidence can be dropped without counting toward repetition.
  readonly pending: readonly {
    readonly key: string
    readonly text: string
    readonly items: readonly {
      readonly ref: string
      readonly scene: string
      readonly at?: number
    }[]
  }[]
}

export type CorrectOutcome =
  | { readonly status: 'corrected'; readonly entry: PreferenceEntry }
  | { readonly status: 'not_found' | 'rejected' }
  | { readonly status: 'profile_unwritable'; readonly profile: UserProfileWriteResult }

export type LearnOutcome =
  | {
      readonly status: 'recorded'
      readonly entry: PreferenceEntry
      readonly profile?: UserProfileWriteResult
    }
  | { readonly status: 'pending'; readonly reason: 'needs_repetition' }
  | {
      readonly status: 'ignored'
      readonly reason:
        | 'one_off'
        | 'no_user_evidence'
        | 'blocked_evidence'
        | 'credential'
        | 'duplicate'
    }

const EMPTY: LedgerState = { entries: [], blockedEvidence: [], blockedTexts: [], pending: [] }
const evidenceHash = (ref: string): string => createHash('sha256').update(ref).digest('hex')
const textHash = (text: string): string => createHash('sha256').update(textKey(text)).digest('hex')
const textKey = (text: string): string => text.trim().toLowerCase().replace(/\s+/g, ' ')

// Chief-private, auditable record of why each preference exists. Never logged with body text.
export class ProfileLearningLedger {
  private readonly lockKey: string

  constructor(
    paths: CowooPaths,
    private readonly profile: UserProfileStore
  ) {
    this.lockKey = paths.dbFile + ':profile-ledger'
  }

  async list(actor: ProfileActor): Promise<readonly PreferenceEntry[]> {
    await this.reconcile(actor)
    return (await this.load()).entries
  }

  /** "Why do you think this?" — message references and correction time for one entry. */
  async explain(actor: ProfileActor, id: string): Promise<PreferenceEntry | null> {
    await this.reconcile(actor)
    return (await this.load()).entries.find((entry) => entry.id === id) ?? null
  }

  async learn(actor: ProfileActor, candidate: PreferenceCandidate): Promise<LearnOutcome> {
    assertProfileAccess(actor, 'private')
    if (actor.kind !== 'chief' && actor.kind !== 'owner') throw new Error('unreachable')
    return withFileLock(this.lockKey, async () => {
      const state = await this.reconcileLocked(await this.load())
      const text = candidate.text.trim()
      // Other agents, web pages and external group members cannot impersonate the user.
      const userEvidence = candidate.evidence.filter((item) => item.author === 'user')
      if (userEvidence.length === 0) return { status: 'ignored', reason: 'no_user_evidence' }
      if (containsCredential(text)) return { status: 'ignored', reason: 'credential' }
      if (candidate.oneOff) return { status: 'ignored', reason: 'one_off' }
      const blocked = new Set(state.blockedEvidence)
      const cutoff = state.blockedTexts.find((item) => item.hash === textHash(text))?.at ?? 0
      const fresh = userEvidence.filter(
        (item) =>
          !blocked.has(evidenceHash(item.messageRef)) &&
          // Unknown message time cannot prove the evidence postdates the deletion.
          (cutoff === 0 || (item.createdAt !== undefined && item.createdAt > cutoff))
      )
      if (fresh.length === 0) return { status: 'ignored', reason: 'blocked_evidence' }
      const key = textKey(text)
      if (state.entries.some((entry) => entry.status === 'active' && textKey(entry.text) === key)) {
        return { status: 'ignored', reason: 'duplicate' }
      }

      const refs = new Set(fresh.map((item) => item.messageRef))
      let pending = state.pending
      if (candidate.strength === 'inferred') {
        const prior = pending.find((item) => item.key === key)
        // Earlier pending evidence that was since blocked (or predates a deletion) no longer counts.
        const kept = (prior?.items ?? []).filter(
          (item) =>
            !blocked.has(evidenceHash(item.ref)) &&
            (cutoff === 0 || (item.at !== undefined && item.at > cutoff))
        )
        const items = new Map(kept.map((item) => [item.ref, item]))
        for (const item of fresh) {
          items.set(item.messageRef, {
            ref: item.messageRef,
            scene: item.sceneId,
            ...(item.createdAt !== undefined ? { at: item.createdAt } : {})
          })
        }
        const merged = [...items.values()]
        const scenes = new Set(merged.map((item) => item.scene))
        // Inferred preferences need repeated evidence across scenes; a single message is not enough.
        if (merged.length < 2 || scenes.size < 2) {
          await this.save({
            ...state,
            pending: [...pending.filter((item) => item.key !== key), { key, text, items: merged }]
          })
          return { status: 'pending', reason: 'needs_repetition' }
        }
        for (const item of merged) refs.add(item.ref)
        pending = pending.filter((item) => item.key !== key)
      }

      const target = candidate.sensitive ? 'private' : 'shared'
      const entry: PreferenceEntry = {
        id: randomUUID(),
        text,
        target,
        status: 'active',
        evidenceRefs: [...refs],
        createdAt: new Date().toISOString()
      }
      const profile =
        target === 'shared'
          ? await this.profile.update(actor, (current) => appendLine(current, text))
          : undefined
      if (profile && profile.status !== 'saved') {
        // Keep the learned fact auditable but do not make an invalid shared notes effective.
        await this.save({
          ...state,
          pending,
          entries: [...state.entries, { ...entry, target: 'private' }]
        })
        return { status: 'recorded', entry: { ...entry, target: 'private' }, profile }
      }
      await this.save({ ...state, pending, entries: [...state.entries, entry] })
      return { status: 'recorded', entry, ...(profile ? { profile } : {}) }
    })
  }

  /** User correction: replaces an entry; the old evidence can no longer regenerate the old text. */
  async correct(actor: ProfileActor, id: string, newText: string): Promise<CorrectOutcome> {
    assertProfileAccess(actor, 'private')
    return withFileLock(this.lockKey, async () => {
      const state = await this.reconcileLocked(await this.load())
      const old = state.entries.find((entry) => entry.id === id && entry.status === 'active')
      if (!old) return { status: 'not_found' }
      if (containsCredential(newText) || newText.trim().length === 0) return { status: 'rejected' }
      const now = new Date().toISOString()
      const replacement: PreferenceEntry = {
        ...old,
        id: randomUUID(),
        text: newText.trim(),
        createdAt: now,
        correctedAt: now,
        supersedes: old.id
      }
      if (old.target === 'shared') {
        const profile = await this.profile.update(actor, (current) =>
          replaceLine(current, old.text, newText.trim())
        )
        // An invalid replacement (e.g. over the size cap) must not leave the old preference effective.
        if (profile.status !== 'saved') return { status: 'profile_unwritable', profile }
      }
      const blockedEvidence = [...state.blockedEvidence, ...old.evidenceRefs.map(evidenceHash)]
      await this.save({
        entries: [...state.entries.filter((entry) => entry.id !== id), replacement],
        blockedEvidence,
        blockedTexts: [...state.blockedTexts, { hash: textHash(old.text), at: Date.now() }],
        pending: dropBlockedPending(state.pending, blockedEvidence)
      })
      return { status: 'corrected', entry: replacement }
    })
  }

  /** Forget: removes the line from shared notes, clears the private text, keeps only evidence hashes. */
  async forget(actor: ProfileActor, id: string): Promise<boolean> {
    assertProfileAccess(actor, 'private')
    return withFileLock(this.lockKey, async () => {
      const state = await this.load()
      const old = state.entries.find((entry) => entry.id === id)
      if (!old) return false
      if (old.target === 'shared' && old.status === 'active') {
        await this.profile.update(actor, (current) => replaceLine(current, old.text, null))
      }
      const tombstone: PreferenceEntry = {
        id: old.id,
        text: '',
        target: old.target,
        status: 'forgotten',
        evidenceRefs: [],
        createdAt: old.createdAt,
        correctedAt: new Date().toISOString()
      }
      const blockedEvidence = [...state.blockedEvidence, ...old.evidenceRefs.map(evidenceHash)]
      await this.save({
        entries: state.entries.map((entry) => (entry.id === id ? tombstone : entry)),
        blockedEvidence,
        blockedTexts: [...state.blockedTexts, { hash: textHash(old.text), at: Date.now() }],
        pending: dropBlockedPending(
          state.pending.filter((item) => item.key !== textKey(old.text)),
          blockedEvidence
        )
      })
      return true
    })
  }

  /** Owner hand-edits of shared notes: a removed or rewritten line counts as a deletion of that preference. */
  async reconcile(actor: ProfileActor): Promise<number> {
    assertProfileAccess(actor, 'private')
    return withFileLock(this.lockKey, async () => {
      const before = await this.load()
      const after = await this.reconcileLocked(before)
      return after === before ? 0 : after.entries.filter((e, i) => e !== before.entries[i]).length
    })
  }

  private async reconcileLocked(state: LedgerState): Promise<LedgerState> {
    const snapshot = await this.profile.readEffective({ kind: 'chief' })
    if (!snapshot) {
      if (!state.entries.some((e) => e.status === 'active' && e.target === 'shared')) return state
    }
    const present = new Set(
      (snapshot?.content ?? '').split('\n').map((line) => line.replace(/^\s*[-*]\s+/, '').trim())
    )
    const gone = state.entries.filter(
      (e) => e.status === 'active' && e.target === 'shared' && !present.has(e.text)
    )
    if (gone.length === 0) return state
    const ids = new Set(gone.map((e) => e.id))
    const now = Date.now()
    const next: LedgerState = {
      entries: state.entries.map((e) =>
        ids.has(e.id)
          ? {
              id: e.id,
              text: '',
              target: e.target,
              status: 'forgotten',
              evidenceRefs: [],
              createdAt: e.createdAt,
              correctedAt: new Date(now).toISOString()
            }
          : e
      ),
      blockedEvidence: [
        ...state.blockedEvidence,
        ...gone.flatMap((e) => e.evidenceRefs.map(evidenceHash))
      ],
      blockedTexts: [
        ...state.blockedTexts,
        ...gone.map((e) => ({ hash: textHash(e.text), at: now }))
      ],
      pending: dropBlockedPending(
        state.pending.filter((p) => !gone.some((e) => textKey(e.text) === p.key)),
        [...state.blockedEvidence, ...gone.flatMap((e) => e.evidenceRefs.map(evidenceHash))]
      )
    }
    await this.save(next)
    return next
  }

  private async load(): Promise<LedgerState> {
    const raw = this.profile.db
      .prepare('SELECT ledger_json FROM woo_preferences WHERE id=1')
      .get()?.ledger_json
    if (!raw) return EMPTY
    const parsed = {
      ...EMPTY,
      ...(JSON.parse(String(raw), (key, value) =>
        key === 'target' && value === 'user_md' ? 'shared' : value
      ) as Partial<LedgerState>)
    }
    // Drop pre-release pending records that lack per-message items.
    return { ...parsed, pending: parsed.pending.filter((p) => Array.isArray(p.items)) }
  }

  private async save(state: LedgerState): Promise<void> {
    this.profile.db
      .prepare('UPDATE woo_preferences SET ledger_json=? WHERE id=1')
      .run(JSON.stringify(state))
  }
}

function appendLine(current: string, text: string): string {
  const base = current.replace(/\n*$/, '')
  return `${base.length > 0 ? `${base}\n` : '# Work preferences\n'}- ${text}\n`
}

function replaceLine(current: string, oldText: string, next: string | null): string {
  const lines = current.split('\n')
  const index = lines.findIndex((line) => line.replace(/^\s*[-*]\s+/, '').trim() === oldText)
  if (index < 0) return current
  if (next === null) lines.splice(index, 1)
  else lines[index] = `- ${next}`
  return lines.join('\n')
}

function dropBlockedPending(
  pending: LedgerState['pending'],
  blockedEvidence: readonly string[]
): LedgerState['pending'] {
  const blocked = new Set(blockedEvidence)
  return pending
    .map((entry) => ({
      ...entry,
      items: entry.items.filter((item) => !blocked.has(evidenceHash(item.ref)))
    }))
    .filter((entry) => entry.items.length > 0)
}
