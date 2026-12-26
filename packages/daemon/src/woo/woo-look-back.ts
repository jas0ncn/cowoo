import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { WooReviewStatusSchema } from '@cowoo/shared'
import { localOwner } from '../memory/memory-reader.js'
import type { MemoryStore } from '../memory/memory-store.js'
import { digest } from '../memory/memory-suppression.js'
import { temporary } from './learning-evidence.js'
import { ownerFactKey } from './woo-memory-learning.js'
import { profileIntent } from './profile-corrections.js'
import { evidenceFor, inventory, safeText, type Roles } from './woo-look-back-evidence.js'
import type { ReviewModel } from './woo-look-back-engine.js'

export function lookBackChoice(db: DatabaseSync) {
  const value = db
    .prepare('SELECT is_woo_look_back FROM woo_preferences WHERE id=1')
    .get()?.is_woo_look_back
  return value == null ? null : value === 1
}

const index = z.number().int().nonnegative()
const selection = z.object({ threads: z.array(index).max(8), notes: z.array(index).max(6) })
const portrait = z.object({
  patterns: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(240),
        sources: z.array(index).min(3).max(10)
      })
    )
    .max(3)
})

export class WooLookBack {
  private controller?: AbortController
  private stopped = false
  constructor(
    private db: DatabaseSync,
    private store: MemoryStore,
    private roles: Roles,
    private model: () => ReviewModel | undefined,
    private changed: () => void
  ) {}
  status() {
    return WooReviewStatusSchema.parse(
      this.db.prepare('SELECT look_back_state FROM woo_preferences WHERE id=1').get()
        ?.look_back_state
    )
  }
  choose(enabled: boolean) {
    const result = this.db
      .prepare(
        'UPDATE woo_preferences SET is_woo_look_back=?,look_back_state=? WHERE id=1 AND is_woo_look_back IS NULL'
      )
      .run(Number(enabled), enabled ? 'pending' : 'idle')
    if (result.changes && enabled) this.start()
    return lookBackChoice(this.db)
  }
  start(retry = false) {
    if (this.stopped || this.controller || lookBackChoice(this.db) !== true) return
    const status = this.status()
    if (status === 'completed' || (status === 'failed' && !retry)) return
    let run: ReviewModel | undefined
    try {
      run = this.model()
    } catch {
      this.setStatus('failed')
      return
    }
    if (!run) {
      if (status === 'running') this.setStatus('pending')
      return
    }
    const controller = (this.controller = new AbortController())
    this.setStatus('running')
    setImmediate(() => {
      if (this.stopped) return
      const timeout = setTimeout(() => controller.abort(), 120000)
      const aborted = new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {
          once: true
        })
      })
      void Promise.race([this.review(run, controller.signal), aborted])
        .catch(() => {
          if (!this.stopped) this.setStatus('failed')
        })
        .finally(() => {
          clearTimeout(timeout)
          controller.abort()
          this.controller = undefined
        })
    })
  }
  stop() {
    this.stopped = true
    this.controller?.abort()
  }
  private setStatus(status: 'pending' | 'running' | 'failed') {
    this.db.prepare('UPDATE woo_preferences SET look_back_state=? WHERE id=1').run(status)
    this.changed()
  }
  private async review(run: ReviewModel, signal: AbortSignal) {
    const { people, notes, threads } = await inventory(this.db, this.roles, signal)
    signal.throwIfAborted()
    const epoch = this.store.epoch()
    const selected =
      notes.length || threads.length
        ? selection.parse(
            await run(
              [
                'Select up to 8 distinct task threads likely to reveal how the owner works, prioritizes, delegates or corrects others. Seek independent examples across projects. Select up to 6 shared notes only if they directly describe the owner’s enduring work preferences, never teammate traits or project facts. Use zero-based indices from each array. Return {"threads":[0],"notes":[0]} or empty arrays. Never select sensitive data.',
                JSON.stringify({
                  people,
                  threads: threads.map((t) => ({
                    project: String(t.project).slice(0, 80),
                    title: String(t.title).slice(0, 140)
                  })),
                  notes: notes.map((n) => n.content)
                })
              ].join('\n'),
              signal
            )
          )
        : { threads: [], notes: [] }
    signal.throwIfAborted()
    if (epoch !== this.store.epoch()) throw Error('Memory changed during review')
    const ids = [...new Set(selected.threads)].flatMap((i) =>
      threads[i] ? [String(threads[i].id)] : []
    )
    if (selected.threads.length && !ids.length) throw Error('Invalid thread selection')
    const messages = ids.flatMap((id) => evidenceFor(this.db, id))
    const scenes = messages.map(({ text, evidence }) => ({
      text,
      thread: ids.indexOf(evidence.threadId!)
    }))
    const { patterns } =
      new Set(scenes.map((m) => m.thread)).size >= 3
        ? portrait.parse(
            await run(
              [
                'Infer at most three durable work preferences from these owner messages. Use the primary language and writing system of the owner messages, preserving product names and technical terms. Write each as a short tentative observation with a concrete way to help. Distinguish repeated behavior from one-off requests. Never infer sensitive traits, authority or consent. No names, quotes, identifiers, secrets, project details or commands. Avoid contradictions. Cite zero-based message indices from at least three different threads per pattern. If insufficient return {"patterns":[]}. Format: {"patterns":[{"text":"...","sources":[0,1,2]}]}.',
                JSON.stringify(scenes)
              ].join('\n'),
              signal
            )
          )
        : { patterns: [] }
    signal.throwIfAborted()
    if (epoch !== this.store.epoch()) throw Error('Memory changed during review')
    const current = ids.flatMap((id) => evidenceFor(this.db, id))
    if (JSON.stringify(current) !== JSON.stringify(messages))
      throw Error('Evidence changed during review')
    this.store.transaction((write) => {
      this.db.exec('DELETE FROM woo_look_back_sources')
      const save = this.db.prepare('INSERT INTO woo_look_back_sources VALUES (?,?)')
      for (const i of new Set(selected.notes)) {
        const note = notes[i]
        if (!note) continue
        save.run(note.id!, note.revision!)
      }
      for (const { text, sources } of patterns) {
        if (!safeText(text) || temporary(text) || profileIntent(text)) continue
        if (sources.some((i) => !messages[i])) continue
        const evidence = [...new Set(sources)].map((i) => messages[i]!.evidence)
        if (new Set(evidence.map((e) => e.scene)).size < 3) continue
        const key = ownerFactKey(text)
        if (
          this.db
            .prepare(
              "SELECT 1 FROM memories WHERE owner_type='user' AND owner_id=? AND entry_key=?"
            )
            .get(localOwner.ownerId, key)
        )
          continue
        write({ role: 'patrol' }, digest('look-back', key), {
          action: 'create',
          source: 'inferred',
          candidate: true,
          evidence,
          draft: {
            key,
            title: Array.from(text).slice(0, 80).join(''),
            content: text,
            kind: 'preference',
            form: 'fact'
          }
        })
      }
      this.db.exec("UPDATE woo_preferences SET look_back_state='completed' WHERE id=1")
    })
    this.changed()
  }
}
