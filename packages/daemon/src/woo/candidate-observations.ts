import type { DatabaseSync } from 'node:sqlite'
import { MemoryError, localOwner } from '../memory/memory-reader.js'
import type { MemoryStore } from '../memory/memory-store.js'
import { digest } from '../memory/memory-suppression.js'
import {
  ownerMessage,
  normalizeFact,
  sensitiveFact,
  temporary,
  unsafeMemory
} from './learning-evidence.js'
import { profileIntent } from './profile-corrections.js'
import type { WooMemoryLearning } from './woo-memory-learning.js'
import type { WorkChange } from './follow-ups/follow-up-patrol.js'

const lifetime = 90 * 86400000
const editor = { role: 'desktop', subject: localOwner } as const

// Require a complete first-person statement. Substrings can omit a negation or a condition.
export function candidateStatement(text: string, content: string) {
  const value = normalizeFact(text)
  return (
    value === normalizeFact(content) &&
    text.length <= 500 &&
    /^(?:i (?:prefer|like|enjoy|avoid|usually|always|never|tend to|do not like|don't like) |\u6211(?:\u559c\u6b22|\u4e0d\u559c\u6b22|\u4e60\u60ef|\u901a\u5e38|\u66f4\u503e\u5411))/u.test(
      value
    ) &&
    !/[\n\r"`<>\u201c\u201d]|https?:|\b(?:today|tomorrow|deadline|due|this week|by friday|approve|token|secret|diagnosis|credit card)\b|\u4eca\u5929|\u660e\u5929|\u622a\u6b62|\u672c\u5468|\u6279\u51c6/iu.test(
      text
    ) &&
    !sensitiveFact(value) &&
    !temporary(value) &&
    !unsafeMemory(value) &&
    !profileIntent(text)
  )
}

export class CandidateObservations {
  constructor(
    private db: DatabaseSync,
    private store: MemoryStore,
    private learning: WooMemoryLearning,
    private now: () => number = Date.now
  ) {}
  review(changes: readonly WorkChange[]) {
    if (changes.length > 120) throw new MemoryError('invalid')
    const expired = this.db
      .prepare(`SELECT id,revision FROM memories WHERE owner_type='user' AND owner_id='local' AND status='candidate'
      AND json_extract(data,'$.source')='inferred' AND updated_at<=? ORDER BY updated_at LIMIT 50`)
      .all(this.now() - lifetime)
    for (const { id, revision } of expired) {
      this.store.apply(editor, digest('expire', id, revision), {
        action: 'dismiss',
        id: String(id),
        revision: Number(revision)
      })
    }
    for (const { detail, ref, projectId } of changes) {
      if (
        !detail ||
        typeof detail !== 'object' ||
        !('kind' in detail) ||
        detail.kind !== 'message' ||
        !('messageId' in detail) ||
        detail.messageId !== ref ||
        !('senderType' in detail) ||
        detail.senderType !== 'user'
      )
        continue
      try {
        const { text, evidence } = ownerMessage(this.db, ref)
        if (evidence.projectId !== projectId || !candidateStatement(text, text)) continue
        this.learning.observe({
          operationId: digest('candidate', ref),
          messageIds: [ref],
          draft: { kind: 'preference', form: 'fact', title: 'Preference', content: text }
        })
      } catch (error) {
        if (!(error instanceof MemoryError && error.status === 'forbidden')) throw error
      }
    }
  }
  suggestions(limit: number, offset: number) {
    const rows = this.db
      .prepare(`SELECT id FROM memories m WHERE owner_type='user' AND owner_id='local' AND status='candidate'
      AND (json_extract(data,'$.source')='manual' OR (updated_at>? AND (expires_at IS NULL OR expires_at>?)
      AND (SELECT COUNT(DISTINCT json_extract(e.data,'$.scene')) FROM memory_evidence e WHERE e.memory_id=m.id)>=3))
      ORDER BY updated_at DESC,id LIMIT ? OFFSET ?`)
      .all(this.now() - lifetime, this.now(), limit + 1, offset)
    return {
      items: rows.slice(0, limit).map((row) => this.store.get(editor, String(row.id))!),
      nextOffset: rows.length > limit ? offset + limit : null
    }
  }
}
