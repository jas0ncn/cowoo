import type { DatabaseSync } from 'node:sqlite'
import { MemoryProfileUpdateSchema, MemoryUndoSchema, type WooPreferences } from '@cowoo/shared'
import { withTransaction } from '../db/row-mappers.js'
import { MemoryError } from '../memory/memory-reader.js'
import { digest } from '../memory/memory-suppression.js'
import { readWooPreferences, wooPreferences } from './woo-preferences.js'
import { normalizeFact, ownerRequest, temporary, unsafeMemory } from './learning-evidence.js'

const phrases: Partial<Record<keyof WooPreferences, Record<string, RegExp>>> = {
  tone: {
    direct: /^(?:be direct|use a direct tone|\u76f4\u63a5\u4e00\u70b9)$/u,
    warm: /^(?:use a warm tone|\u6e29\u548c\u4e00\u70b9)$/u,
    playful: /^(?:use a playful tone|\u6d3b\u6cfc\u4e00\u70b9)$/u
  },
  replyFormat: {
    summary:
      /^(?:lead with conclusions|give me the summary first|\u5148\u8bf4\u7ed3\u8bba|\u7ed3\u8bba\u4f18\u5148)$/u,
    steps: /^(?:reply in steps|\u5206\u6b65\u56de\u590d)$/u,
    detail: /^(?:give detailed analysis|\u8be6\u7ec6\u5206\u6790)$/u
  }
}

export function profileIntent(message: string) {
  const text = normalizeFact(message)
    .replace(
      /^(?:please |from now on,? |always |\u4ee5\u540e(?:\u4f60)?(?:\u56de\u590d\u6211)?)/u,
      ''
    )
    .replace(/[.!\u3002\uff01]$/u, '')
  const name = /^(?:call me |\u53eb\u6211)([\p{L}\p{M} ._-]{1,64})$/u.exec(text)
  if (name) return { field: 'name', value: name[1] } as const
  for (const [field, choices] of Object.entries(phrases)) {
    for (const [value, pattern] of Object.entries(choices))
      if (pattern.test(text)) return { field, value }
  }
  const match = /^set my (name|workstyle|temperament|replyformat|tone|about) to (.+)$/.exec(text)
  if (match)
    return {
      field:
        match[1] === 'workstyle'
          ? 'workStyle'
          : match[1] === 'replyformat'
            ? 'replyFormat'
            : match[1],
      value: match[2]
    }
  return null
}

type Receipt = { id: 'profile'; status: 'updated'; revision: number; field: keyof WooPreferences }
export class ProfileCorrections {
  // Keep only one short-lived undo value. Never put replaced profile values in audit logs.
  private previous?: {
    operationId: string
    revision: number
    before: WooPreferences | null
    field: keyof WooPreferences
    until: number
  }
  constructor(
    private db: DatabaseSync,
    private now: () => number = Date.now,
    private changed?: () => void
  ) {}
  update(responseId: string, body: unknown) {
    const { operationId, preferences, revision } = MemoryProfileUpdateSchema.parse(body)
    const { text, evidence } = ownerRequest(this.db, responseId)
    const hash = digest(preferences, revision)
    const key = digest(operationId)
    const old = this.db
      .prepare(
        "SELECT fingerprint,result_json FROM woo_work_operations WHERE request_id=? AND kind='profile' AND operation_key=?"
      )
      .get(evidence.messageId, key)
    if (old) {
      if (old.fingerprint !== hash) throw new MemoryError('conflict')
      return JSON.parse(String(old.result_json)) as Receipt
    }
    const snapshot = readWooPreferences(this.db)
    if (snapshot.revision !== revision) throw new MemoryError('conflict')
    // A skipped setup has editable defaults but no persisted profile to restore on undo.
    const before = wooPreferences(this.db)
    const fields = (Object.keys(preferences) as (keyof WooPreferences)[]).filter(
      (k) => preferences[k] !== snapshot.preferences[k]
    )
    const field = fields[0]
    if (
      temporary(text) ||
      unsafeMemory(text) ||
      unsafeMemory(preferences.name) ||
      unsafeMemory(preferences.about)
    )
      throw new MemoryError('forbidden')
    const intent = profileIntent(text)
    if (
      fields.length !== 1 ||
      !field ||
      !intent ||
      intent.field !== field ||
      intent.value !== normalizeFact(preferences[field])
    ) {
      return { status: 'pending' as const, reason: 'confirm_profile_change', revision, fields }
    }
    const receipt: Receipt = { id: 'profile', revision: revision + 1, status: 'updated', field }
    withTransaction(this.db, () => {
      this.save(revision, preferences)
      this.db
        .prepare(
          "INSERT INTO woo_work_operations(request_id,kind,operation_key,fingerprint,result_json) VALUES(?,'profile',?,?,?)"
        )
        .run(evidence.messageId, key, hash, JSON.stringify(receipt))
    })
    this.previous = {
      operationId,
      revision: receipt.revision,
      before,
      field,
      until: this.now() + 300000
    }
    this.changed?.()
    return receipt
  }
  recent() {
    const old = this.previous
    if (!old || old.until <= this.now() || readWooPreferences(this.db).revision !== old.revision)
      return null
    return {
      id: 'profile',
      revision: old.revision,
      previousOperationId: old.operationId,
      expiresAt: old.until,
      status: 'updated'
    } as const
  }
  // Desktop-only. A later settings edit must never be overwritten.
  undo(body: unknown): Receipt {
    const { id, revision, previousOperationId } = MemoryUndoSchema.parse(body)
    const old = this.previous
    if (
      id !== 'profile' ||
      !old ||
      old.operationId !== previousOperationId ||
      revision !== old.revision ||
      this.now() >= old.until
    )
      throw new MemoryError('conflict')
    this.save(revision, old.before)
    this.previous = undefined
    this.changed?.()
    return { id, status: 'updated', revision: revision + 1, field: old.field }
  }
  private save(revision: number, prefs: WooPreferences | null) {
    if (
      !this.db
        .prepare(
          'UPDATE woo_preferences SET preferences_json=?,revision=revision+1 WHERE id=1 AND revision=?'
        )
        .run(prefs === null ? null : JSON.stringify(prefs), revision).changes
    )
      throw new MemoryError('conflict')
  }
}
