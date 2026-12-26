import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { MemoryEvidence, MemoryRecord, MemorySubject } from '@cowoo/shared'
import { MemoryError } from './memory-reader.js'

export const digest = (...values: unknown[]) =>
  createHash('sha256').update(JSON.stringify(values)).digest('hex')
export const subjectHash = (s: MemorySubject) => digest(s.ownerType, s.ownerId)
const normalized = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')
type Fact = MemorySubject & Pick<MemoryRecord, 'key' | 'content' | 'projectId'>
function markers(item: Fact) {
  const scope = item.projectId ?? null
  const marks = [digest(scope, 'text', normalized(item.content))]
  if (item.key) marks.push(digest(scope, 'key', normalized(item.key)))
  return marks
}

export function suppress(db: DatabaseSync, item: MemoryRecord, at: number) {
  const block = db.prepare(`INSERT INTO memory_tombstones VALUES(?,?,?)
 ON CONFLICT(subject_hash,value_hash) DO UPDATE SET cutoff=max(cutoff,excluded.cutoff)`)
  const subject = subjectHash(item)
  const evidence = db
    .prepare('SELECT message_id FROM memory_evidence WHERE memory_id=?')
    .all(item.id)
  for (const mark of markers(item)) {
    block.run(subject, mark, at)
    for (const row of evidence) block.run(subject, digest(mark, 'ref', row.message_id), at)
  }
  db.prepare('DELETE FROM memory_evidence WHERE memory_id=?').run(item.id)
}

export function checkSuppression(
  db: DatabaseSync,
  item: Fact,
  evidence: MemoryEvidence[],
  manual: boolean
) {
  const check = db.prepare(
    'SELECT cutoff FROM memory_tombstones WHERE subject_hash=? AND value_hash=?'
  )
  const subject = subjectHash(item)
  const cutoff = Math.max(
    ...markers(item).map((hash) => Number(check.get(subject, hash)?.cutoff ?? -1))
  )
  if (cutoff < 0) return
  if (
    evidence.some((e) =>
      markers(item).some((mark) => check.get(subject, digest(mark, 'ref', e.messageId)))
    )
  )
    throw new MemoryError('forbidden')
  if ((!manual && !evidence.length) || evidence.some((e) => e.at <= cutoff))
    throw new MemoryError('forbidden')
}
