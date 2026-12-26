import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { DatabaseSync } from 'node:sqlite'
import { MemoryStore } from '../memory/memory-store.js'
import { localOwner, MemoryError } from '../memory/memory-reader.js'
import { digest } from '../memory/memory-suppression.js'
import { normalizeFact, unsafeMemory } from './learning-evidence.js'

const ledgerSchema = z.object({
  entries: z
    .array(
      z.object({
        status: z.enum(['active', 'forgotten']),
        text: z.string(),
        target: z.enum(['user_md', 'shared', 'private'])
      })
    )
    .default([]),
  blockedTexts: z.array(z.object({ hash: z.string(), at: z.number() })).default([]),
  blockedEvidence: z.array(z.string()).default([]),
  pending: z.array(z.object({ text: z.string() })).default([])
})
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const legacyKey = (text: string) => hash(text.trim().toLowerCase().replace(/\s+/g, ' '))
export function checkLegacyCutoff(db: DatabaseSync, text: string, at: number) {
  const row = db
    .prepare(
      "SELECT max(json_extract(value,'$.at')) AS cutoff FROM woo_preferences,json_each(ledger_json,'$.blockedTexts') WHERE json_extract(value,'$.hash')=?"
    )
    .get(legacyKey(text))
  if (typeof row?.cutoff === 'number' && at <= row.cutoff) throw new MemoryError('forbidden')
}

// Invoke during cutover after the original importer and before any model or owner writes.
export function importLegacyMemories(db: DatabaseSync, store: MemoryStore) {
  return store.transaction((write) => {
    const row = db.prepare('SELECT ledger_json,shared_notes FROM woo_preferences WHERE id=1').get()!
    const raw = JSON.parse(String(row.ledger_json ?? '{}'))
    if (raw?.memoryVersion === 1) return { imported: 0 }
    const ledger = ledgerSchema.parse(raw)
    const blocked = new Set(ledger.blockedTexts.map((b) => b.hash))
    const seen = new Set<string>()
    let imported = 0
    const add = (value: string) => {
      const content = value.trim()
      if (!content || blocked.has(legacyKey(content))) return
      if (unsafeMemory(content)) throw new MemoryError('forbidden')
      const key = digest('owner-fact', normalizeFact(content))
      if (seen.has(key)) return
      seen.add(key)
      const importKey = 'legacy-owner:' + key
      if (store.imported(localOwner, importKey)) return
      write(
        { role: 'desktop', subject: localOwner },
        importKey,
        {
          action: 'create',
          source: 'manual',
          candidate: true,
          draft: {
            title: 'Imported preference for review',
            content,
            form: 'note',
            kind: 'preference',
            key
          }
        },
        { importKey }
      )
      imported++
    }
    const notes = String(row.shared_notes ?? '')
    // Removed or edited shared lines must not be reconstructed from stale ledger entries.
    const lines = notes.split(/\r?\n/).map((s) => s.replace(/^\s*[-*]\s+/, '').trim())
    for (const entry of ledger.entries) {
      if (entry.status === 'active' && entry.target === 'private') add(entry.text)
    }
    for (const pending of ledger.pending) add(pending.text)
    for (const line of lines) if (line !== '# Work preferences') add(line)
    db.prepare(
      'UPDATE woo_preferences SET ledger_json=?,shared_notes=NULL,imported=1 WHERE id=1'
    ).run(
      JSON.stringify({
        memoryVersion: 1,
        blockedTexts: ledger.blockedTexts,
        blockedEvidence: ledger.blockedEvidence
      })
    )
    return { imported }
  })
}
