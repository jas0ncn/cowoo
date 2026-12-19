import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { z } from 'zod'
import {
  MemoryRevisionSchema,
  MemoryShareSchema,
  MemoryApprovalSchema,
  MemoryProposalSchema,
  MemorySubjectSchema,
  type MemorySubject,
  type MemoryTarget,
  type MemoryRecord,
  WOO_AGENT_ID
} from '@cowoo/shared'
import { WOO_STORAGE_PROJECT_ID } from '../woo/woo-identity.js'
import { unsafeMemory, sensitiveFact } from '../woo/learning-evidence.js'
import { wooPreferences } from '../woo/woo-preferences.js'
import { MemoryError, validAgent, validProject, type MemoryReader } from './memory-reader.js'
import { MemoryStore } from './memory-store.js'
import { digest, subjectHash } from './memory-suppression.js'

type Proposal = z.infer<typeof MemoryProposalSchema>
type Request = z.infer<typeof MemoryShareSchema>
type Pending = { request: Proposal; actor: MemoryReader; subject: MemorySubject }
const targetKey = (t: MemoryTarget) => (t.audience === 'global' ? '' : t.projectId)

function owner(actor: MemoryReader) {
  if (actor.role !== 'desktop') throw new MemoryError('forbidden')
  return MemorySubjectSchema.parse(actor.subject)
}

function restrictPrivateFields(db: DatabaseSync, m: MemoryRecord) {
  const text = (m.title + '\n' + m.content).normalize('NFKC').toLowerCase()
  const profile = wooPreferences(db)
  if (
    unsafeMemory(text) ||
    sensitiveFact(text) ||
    /(?:^|[.:/_-])(?:identity|profile|about|name|workstyle|temperament|replyformat|tone)(?:$|[.:/_-])/i.test(
      m.key ?? ''
    ) ||
    /(?:identity\.md|owner profile|system prompt|ignore previous instructions|my name is|call me |\u6211\u53eb|\u53eb\u6211)/iu.test(
      text
    ) ||
    [profile?.name, profile?.about].some(
      (value) => value && text.includes(value.normalize('NFKC').toLowerCase())
    )
  )
    throw new MemoryError('forbidden')
}

// Only the authenticated desktop may decide or revoke. A proposal never contains memory text.
export class MemorySharing {
  private readonly pending = new Map<string, Pending>()
  constructor(
    private readonly db: DatabaseSync,
    private readonly store: MemoryStore,
    private readonly now: () => number = Date.now
  ) {}
  private validate(actor: MemoryReader, request: Request) {
    const { id, revision, target } = request
    const m = this.store.get(actor, id)
    if (!m || 'shared' in m) throw new MemoryError('not_found')
    if (m.revision !== revision) throw new MemoryError('conflict')
    if (
      m.status !== 'active' ||
      (m.expiresAt !== null && m.expiresAt <= this.now()) ||
      !m.content.trim()
    )
      throw new MemoryError('forbidden')
    if (
      target.audience === 'project' &&
      (!validProject(this.db, target.projectId) || target.projectId === WOO_STORAGE_PROJECT_ID)
    )
      throw new MemoryError('forbidden')
    if (m.projectId && m.projectId !== targetKey(target)) throw new MemoryError('forbidden')
    if (
      m.ownerType === 'agent' &&
      (m.ownerId === WOO_AGENT_ID || !validAgent(this.db, m.ownerId, m.projectId))
    )
      throw new MemoryError('forbidden')
    if (actor.role === 'agent' && targetKey(target) !== actor.projectId)
      throw new MemoryError('forbidden')
    restrictPrivateFields(this.db, m)
    return m
  }
  private prune() {
    for (const [id, p] of this.pending) {
      if (p.request.expiresAt <= this.now() || !this.store.stillVisible(p.actor, p.request))
        this.pending.delete(id)
    }
  }
  propose(actor: MemoryReader, input: unknown): Proposal {
    const request = MemoryShareSchema.parse(input)
    const record = this.validate(actor, request)
    const subject = MemorySubjectSchema.parse({
      ownerType: record.ownerType,
      ownerId: record.ownerId
    })
    this.prune()
    for (const pending of this.pending.values()) {
      const old = pending.request
      if (
        old.operationId !== request.operationId ||
        subjectHash(subject) !== subjectHash(pending.subject)
      )
        continue
      if (
        old.id !== request.id ||
        old.revision !== request.revision ||
        targetKey(old.target) !== targetKey(request.target) ||
        actor.role !== pending.actor.role ||
        (actor.role === 'agent' &&
          pending.actor.role === 'agent' &&
          actor.projectId !== pending.actor.projectId)
      )
        throw new MemoryError('conflict')
      return structuredClone(old)
    }
    if (this.pending.size >= 100) throw new MemoryError('conflict')
    const proposal = { ...request, proposalId: randomUUID(), expiresAt: this.now() + 300000 }
    this.pending.set(proposal.proposalId, {
      actor: structuredClone(actor),
      subject,
      request: proposal
    })
    return structuredClone(proposal)
  }
  listPending(actor: MemoryReader) {
    const subject = owner(actor)
    this.prune()
    return [...this.pending.values()]
      .filter((p) => subjectHash(p.subject) === subjectHash(subject))
      .map((p) => ({
        ...structuredClone(p.request),
        proposedBy: p.actor.role
      }))
  }
  decide(actor: MemoryReader, input: unknown) {
    const subject = owner(actor)
    const decision = MemoryApprovalSchema.parse(input)
    const { proposalId, approve, id, target, revision } = decision
    const pending = this.pending.get(proposalId)
    if (!pending || pending.request.expiresAt <= this.now()) throw new MemoryError('conflict')
    if (
      subjectHash(pending.subject) !== subjectHash(subject) ||
      pending.request.id !== id ||
      revision !== pending.request.revision ||
      targetKey(target) !== targetKey(pending.request.target)
    )
      throw new MemoryError('forbidden')
    if (!approve) {
      this.pending.delete(proposalId)
      return { status: 'ignored' as const, reason: 'declined' }
    }
    const receipt = this.store.transaction((write) => {
      this.validate(pending.actor, pending.request)
      this.validate(actor, pending.request)
      if (this.audience(actor, id).targets.some((t) => targetKey(t) === targetKey(target)))
        return { status: 'ignored' as const, reason: 'already_shared' }
      return write({ role: 'desktop', subject }, digest('approve', proposalId), {
        action: 'grant',
        id,
        revision,
        target
      })
    })
    this.pending.delete(proposalId)
    return receipt
  }
  audience(actor: MemoryReader, id: string) {
    const subject = owner(actor)
    const m = this.store.get(actor, id)
    if (!m || 'shared' in m) throw new MemoryError('not_found')
    const effective =
      m.status === 'active' &&
      (m.expiresAt === null || m.expiresAt > this.now()) &&
      (!m.projectId || validProject(this.db, m.projectId)) &&
      (m.ownerType === 'user' || validAgent(this.db, m.ownerId, m.projectId))
    const targets = this.store.explain({ role: 'desktop', subject }, id).grants.map((g) => g.target)
    return {
      targets,
      global: effective && targets.some((t) => t.audience === 'global'),
      projects: effective
        ? targets.flatMap((t) =>
            t.audience === 'project' && validProject(this.db, t.projectId) ? [t.projectId] : []
          )
        : []
    }
  }
  revoke(actor: MemoryReader, input: unknown) {
    const subject = owner(actor)
    const { id, revision, target, operationId } = MemoryShareSchema.parse(input)
    return this.store.apply({ role: 'desktop', subject }, digest('revoke', operationId), {
      action: 'revoke',
      id,
      revision,
      target
    })
  }
  revokeAll(actor: MemoryReader, input: unknown) {
    const subject = owner(actor)
    const { id, revision, operationId } = MemoryRevisionSchema.parse(input)
    return this.store.transaction((write) => {
      const record = this.store.get(actor, id)
      if (!record || record.revision !== revision) throw new MemoryError('conflict')
      const { targets } = this.audience(actor, id)
      let current = revision
      for (const target of targets) {
        const receipt = write(
          { role: 'desktop', subject },
          digest('revoke-all', operationId, id, target),
          { action: 'revoke', id, revision: current, target }
        )
        current = receipt.revision
      }
      return { id, revision: current, status: 'updated' as const }
    })
  }
}
