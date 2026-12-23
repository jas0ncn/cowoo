import { candidateStatement } from './candidate-observations.js'
import type { DatabaseSync } from 'node:sqlite'
import {
  MemoryCorrectSchema,
  MemoryLearnSchema,
  MemoryRevisionSchema,
  MemoryUndoSchema,
  type MemoryEvidence,
  type MemoryQuery,
  type MemoryReceipt,
  type MemoryRecord
} from '@cowoo/shared'
import { MemoryError, localOwner } from '../memory/memory-reader.js'
import { MemoryStore } from '../memory/memory-store.js'
import { digest } from '../memory/memory-suppression.js'
import {
  learningIntent,
  normalizeFact,
  ownerMessage,
  ownerRequest,
  sensitiveFact,
  unsafeMemory
} from './learning-evidence.js'
import { checkLegacyCutoff } from './import-legacy-memories.js'
import { profileIntent } from './profile-corrections.js'

const woo = { role: 'woo' } as const
const editor = { role: 'desktop', subject: localOwner } as const
const ignored = (reason: string) => ({ status: 'ignored' as const, reason })
const titleFor = (text: string) => Array.from(text.trim()).slice(0, 100).join('')
export const ownerFactKey = (content: string) => digest('owner-fact', normalizeFact(content))
const clearProfileField = /^(?:name|workStyle|temperament|replyFormat|tone|about)$/i

export function inspectWooLearning(db: DatabaseSync, responseId: string, body: unknown) {
  const { draft, messageIds, operationId } = MemoryLearnSchema.parse(body)
  const current = ownerRequest(db, responseId)
  const content = draft.content.trim()
  if (
    draft.projectId ||
    draft.pinned ||
    draft.form !== 'fact' ||
    content.length > 2000 ||
    unsafeMemory(draft.title)
  )
    return ignored('invalid_fact')
  if (
    profileIntent(current.text) ||
    profileIntent(content) ||
    clearProfileField.test(draft.key ?? '')
  )
    return ignored('use_profile')
  const intent = learningIntent(current.text, content)
  if (intent === 'reject') return ignored('unsupported_or_temporary')
  return { draft, messageIds, operationId, current, content, intent }
}

export class WooMemoryLearning {
  private undoState?: {
    id: string
    revision: number
    op: string
    until: number
    before?: MemoryRecord
  }
  constructor(
    private db: DatabaseSync,
    private store: MemoryStore,
    private now: () => number = Date.now
  ) {}
  list(query: MemoryQuery = {}) {
    return this.store.list(woo, query)
  }
  explain(id: string) {
    return this.store.explain(woo, id)
  }
  learn(responseId: string, body: unknown) {
    const request = inspectWooLearning(this.db, responseId, body)
    if ('status' in request) return request
    const { draft, messageIds, operationId, current, content, intent } = request
    const evidence = this.evidence(current, content, messageIds)
    if (intent === 'candidate') {
      if (
        evidence.some((e) => !candidateStatement(ownerMessage(this.db, e.messageId).text, content))
      )
        return ignored('not_eligible')
      return this.mergeCandidate(operationId, content, draft.kind, evidence, woo)
    }
    const key = ownerFactKey(content)
    if (this.store.list(editor, { key, status: 'candidate' }).items.length)
      return ignored('confirm_existing_candidate')
    const receipt = this.store.apply(woo, operationId, {
      action: 'create',
      candidate: false,
      source: 'explicit',
      draft: {
        content,
        title: titleFor(content),
        kind: draft.kind,
        form: 'fact',
        key,
        expiresAt: draft.expiresAt
      },
      evidence
    })
    if (receipt.status === 'recorded') this.rememberUndo(receipt, operationId)
    return receipt
  }
  // F supplies an independently verified owner message from its bounded patrol window.
  observe(body: unknown) {
    const { draft, messageIds, operationId } = MemoryLearnSchema.parse(body)
    const content = draft.content.trim()
    if (
      messageIds?.length !== 1 ||
      draft.projectId ||
      draft.form !== 'fact' ||
      content.length > 2000 ||
      sensitiveFact(content) ||
      profileIntent(content)
    )
      return ignored('not_eligible')
    const m = ownerMessage(this.db, messageIds[0]!)
    if (
      !candidateStatement(m.text, content) ||
      learningIntent(m.text, content) === 'reject' ||
      profileIntent(m.text)
    )
      return ignored('not_eligible')
    checkLegacyCutoff(this.db, content, m.evidence.at)
    return this.mergeCandidate(operationId, content, draft.kind, [m.evidence], { role: 'patrol' })
  }
  private mergeCandidate(
    operationId: string,
    content: string,
    kind: MemoryRecord['kind'],
    refs: MemoryEvidence[],
    actor: typeof woo | { role: 'patrol' }
  ) {
    const key = ownerFactKey(content)
    if (
      this.store.list(editor, { key }).items.length ||
      this.store.list(editor, { key, status: 'archived' }).items.length
    )
      return ignored('duplicate')
    const existing = this.store.list(editor, { key, status: 'candidate' }).items[0]
    const seen = this.db.prepare(
      `SELECT 1 FROM memory_evidence WHERE memory_id=? AND (message_id=? OR json_extract(data,'$.scene')=?) LIMIT 1`
    )
    const scenes = new Set<string>()
    const evidence = refs.filter((e) => {
      if (scenes.has(e.scene) || (existing && seen.get(existing.id, e.messageId, e.scene)))
        return false
      scenes.add(e.scene)
      return true
    })
    if (!evidence.length) return ignored('duplicate')
    return this.store.apply(
      actor,
      operationId,
      existing
        ? { action: 'update', id: existing.id, revision: existing.revision, evidence }
        : {
            action: 'create',
            candidate: true,
            source: 'inferred',
            draft: { content, title: titleFor(content), kind, key, form: 'fact' },
            evidence
          }
    )
  }
  correct(responseId: string, body: unknown) {
    const { patch, id, revision, operationId, messageIds } = MemoryCorrectSchema.parse(body)
    const current = ownerRequest(this.db, responseId)
    const old = this.owned(id)
    const content = patch.content?.trim()
    if (
      !content ||
      content.length > 2000 ||
      Object.keys(patch).length !== 1 ||
      profileIntent(content) ||
      unsafeMemory(current.text) ||
      ![
        'Update memory ' + id + ' to ' + content,
        'Replace ' + old.content + ' with ' + content,
        '\u628a' + old.content + '\u6539\u6210' + content
      ].some((v) => normalizeFact(v) === normalizeFact(current.text))
    )
      return ignored('confirm_correction')
    const evidence = this.evidence(current, content, messageIds, true)
    const receipt = this.store.apply(woo, operationId, {
      action: 'update',
      id,
      revision,
      patch: { title: titleFor(content), content },
      replacementKey: ownerFactKey(content),
      evidence
    })
    if (old.revision === revision) this.rememberUndo(receipt, operationId, old)
    return receipt
  }
  // Call only from an authenticated desktop decision. Model proposals cannot authorize changes.
  decide(action: 'confirm' | 'dismiss' | 'forget', body: unknown) {
    const { operationId, id, revision } = MemoryRevisionSchema.parse(body)
    const result = this.store.transaction((write) => {
      const old = this.store.get(editor, id)
      const receipt = write(editor, operationId, { action, id, revision })
      if (action === 'forget' && old && !('shared' in old)) {
        const draft = this.db.prepare('SELECT draft FROM woo_preferences WHERE id=1').get()?.draft
        if (typeof draft === 'string' && normalizeFact(draft).includes(normalizeFact(old.content)))
          this.db.prepare('UPDATE woo_preferences SET draft=NULL WHERE id=1').run()
        const rows = this.db
          .prepare(
            "SELECT data FROM memories WHERE owner_type='user' AND project_id IS ? AND status IN ('candidate','active','archived')"
          )
          .iterate(old.projectId ?? null)
        const matches: MemoryRecord[] = []
        for (const row of rows) {
          const other = JSON.parse(String(row.data)) as MemoryRecord
          if (normalizeFact(other.content) === normalizeFact(old.content)) matches.push(other)
        }
        for (const other of matches)
          write(editor, digest(operationId, other.id), {
            action: 'forget',
            id: other.id,
            revision: other.revision
          })
      }
      return receipt
    })
    this.undoState = undefined
    return result
  }
  recent() {
    const old = this.undoState
    if (
      !old ||
      old.until <= this.now() ||
      this.store.get(editor, old.id)?.revision !== old.revision
    )
      return null
    return {
      id: old.id,
      revision: old.revision,
      previousOperationId: old.op,
      expiresAt: old.until,
      status: old.before ? 'updated' : 'recorded'
    } as const
  }
  undo(body: unknown) {
    const { id, revision, operationId, previousOperationId } = MemoryUndoSchema.parse(body)
    const old = this.undoState
    if (
      !old ||
      old.id !== id ||
      old.revision !== revision ||
      old.op !== previousOperationId ||
      old.until <= this.now()
    )
      throw new MemoryError('conflict')
    const result = old.before
      ? this.store.apply(editor, operationId, {
          action: 'update',
          id,
          revision,
          patch: { content: old.before.content, title: old.before.title },
          replacementKey: old.before.key
        })
      : this.store.apply(editor, operationId, { action: 'forget', id, revision })
    this.undoState = undefined
    return result
  }
  private rememberUndo(receipt: MemoryReceipt, op: string, before?: MemoryRecord) {
    this.undoState = {
      id: receipt.id,
      revision: receipt.revision,
      op,
      before,
      until: this.now() + 300000
    }
  }
  private owned(id: string) {
    const record = this.store.get(woo, id)
    if (!record || 'shared' in record || record.status !== 'active')
      throw new MemoryError('not_found')
    return record
  }
  private evidence(
    current: ReturnType<typeof ownerMessage>,
    content: string,
    ids?: string[],
    correction = false
  ) {
    const refs = new Set([current.evidence.messageId, ...(ids ?? [])])
    if (refs.size > 20) throw new MemoryError('invalid')
    return [...refs].map((ref) => {
      const m = ownerMessage(this.db, ref)
      checkLegacyCutoff(this.db, content, m.evidence.at)
      if (
        m.evidence.at > current.evidence.at ||
        (!(correction && ref === current.evidence.messageId) &&
          learningIntent(m.text, content) === 'reject')
      )
        throw new MemoryError('forbidden')
      return m.evidence
    })
  }
}
