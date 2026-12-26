import { scrubForgottenMemoryGrowthRevisions } from '../agents/agent-growth-forgetting.js'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  MemoryRecordSchema,
  MemoryRevisionSchema,
  MemoryExplanationSchema,
  type MemorySubject,
  type MemoryAction,
  type MemoryRecord,
  type MemoryReceipt
} from '@cowoo/shared'
import { withTransaction } from '../db/row-mappers.js'
import { containsCredential } from '../woo/profile-file-access.js'
import { MemoryError, MemoryReaderStore, validProject, validAgent } from './memory-reader.js'
import { checkSuppression, digest, subjectHash, suppress } from './memory-suppression.js'

import { authorize, command, type MemoryCommand, type MemoryWriter } from './memory-command.js'
export type { MemoryCommand, MemoryWriter } from './memory-command.js'
export type MemoryWriteOptions = {
  importKey?: string
  // B and E can couple growth/profile changes to this write. A retry skips the callback.
  atomic?: (db: DatabaseSync, receipt: Readonly<MemoryReceipt>) => undefined
}
export interface MemoryMutation {
  readonly action: MemoryAction
  readonly record: MemoryRecord
}
export class MemoryStore extends MemoryReaderStore {
  private mutationObserver?: (mutation: MemoryMutation) => void
  constructor(
    db: DatabaseSync,
    now: () => number = Date.now,
    private changed?: (event: { kind: 'memories_changed' }) => void
  ) {
    super(db, now)
  }
  setMutationObserver(observer?: (mutation: MemoryMutation) => void): void {
    this.mutationObserver = observer
  }
  imported(subject: MemorySubject, key: string) {
    const row = this.db
      .prepare('SELECT memory_id FROM memory_imports WHERE source_hash=?')
      .get(digest(subjectHash(subject), key))
    return row ? String(row.memory_id) : null
  }
  explain(actor: Exclude<MemoryWriter, { role: 'patrol' }>, id: string) {
    const subject = authorize(actor, 'forget')
    const r = this.get(actor, id)
    if (!r || 'shared' in r || subjectHash(subject) !== subjectHash(r))
      throw new MemoryError('not_found')
    const evidence = this.db
      .prepare('SELECT data FROM memory_evidence WHERE memory_id=? ORDER BY rowid DESC LIMIT 100')
      .all(id)
      .map((row) => JSON.parse(String(row.data)))
    const events = this.db
      .prepare(
        'SELECT memory_id AS memoryId,revision,action,at FROM memory_events WHERE memory_id=? ORDER BY revision DESC LIMIT 100'
      )
      .all(id)
    const grants = this.db
      .prepare('SELECT * FROM memory_grants WHERE memory_id=?')
      .all(id)
      .map((row) => ({
        memoryId: id,
        approvedRevision: row.approved_revision,
        grantedAt: row.granted_at,
        grantedBy: row.granted_by,
        target: row.target ? { audience: 'project', projectId: row.target } : { audience: 'global' }
      }))
    return MemoryExplanationSchema.parse({ memoryId: id, evidence, events, grants })
  }
  apply(
    actor: MemoryWriter,
    operationId: string,
    input: MemoryCommand,
    options: MemoryWriteOptions = {}
  ): MemoryReceipt {
    return this.transaction((write) => write(actor, operationId, input, options))
  }

  // Keep dependent scrubs, imports and grant mutations in the same commit.
  transaction<T>(run: (write: MemoryStore['apply']) => T): T {
    let changed = false
    let open = true
    const result = withTransaction(this.db, () => {
      try {
        const value = run((actor, op, input, options = {}) => {
          if (!open) throw new MemoryError('invalid')
          return this.write(actor, op, input, options, () => {
            changed = true
          })
        })
        if (value instanceof Promise) throw new MemoryError('invalid')
        return value
      } finally {
        open = false
      }
    })
    if (changed && this.changed) queueMicrotask(() => this.changed?.({ kind: 'memories_changed' }))
    return result
  }
  private write(
    actor: MemoryWriter,
    operationId: string,
    input: MemoryCommand,
    options: MemoryWriteOptions,
    changed: () => void
  ): MemoryReceipt {
    const cmd = command.parse(input)
    const subject = authorize(actor, cmd.action)
    const who = digest(
      subjectHash(subject),
      actor.role,
      actor.role === 'agent' ? actor.projectId : null
    )
    const op = digest(MemoryRevisionSchema.shape.operationId.parse(operationId))
    const hash = digest(cmd, options.importKey)
    const at = this.now()
    if (
      actor.role === 'agent' &&
      (!validProject(this.db, actor.projectId) ||
        !validAgent(this.db, actor.agentId, actor.projectId))
    )
      throw new MemoryError('forbidden')
    const prior = this.db
      .prepare('SELECT * FROM memory_events WHERE actor_hash=? AND operation_hash=?')
      .get(who, op)
    if (prior) {
      if (prior.request_hash !== hash) throw new MemoryError('conflict')
      return JSON.parse(String(prior.result))
    }
    if (
      options.importKey !== undefined &&
      (actor.role !== 'desktop' ||
        cmd.action !== 'create' ||
        !options.importKey ||
        this.imported(subject, options.importKey))
    )
      throw new MemoryError('conflict')
    const item = this.prepareChange(subject, cmd, actor, at, !!options.importKey)
    const { id, revision } = item
    const data = JSON.stringify(MemoryRecordSchema.parse(item))
    if (
      item.key &&
      this.db
        .prepare(
          "SELECT 1 FROM memories WHERE owner_type=? AND owner_id=? AND project_id IS ? AND entry_key=? AND status!='forgotten' AND id!=?"
        )
        .get(item.ownerType, item.ownerId, item.projectId ?? null, item.key, id)
    )
      throw new MemoryError('conflict')
    if (cmd.action === 'create')
      this.db.prepare('INSERT INTO memories(id,data) VALUES(?,?)').run(id, data)
    else if (
      !this.db
        .prepare('UPDATE memories SET data=? WHERE id=? AND revision=?')
        .run(data, id, cmd.revision).changes
    )
      throw new MemoryError('conflict')
    if ('evidence' in cmd) {
      const insert = this.db.prepare(
        'INSERT INTO memory_evidence VALUES(?,?,?) ON CONFLICT(memory_id,message_id) DO NOTHING'
      )
      for (const e of cmd.evidence) insert.run(id, e.messageId, JSON.stringify(e))
    }
    if (options.importKey)
      this.db
        .prepare('INSERT INTO memory_imports VALUES(?,?,?)')
        .run(digest(subjectHash(subject), options.importKey), id, at)
    const receipt: MemoryReceipt = {
      id,
      revision,
      status:
        item.status === 'candidate' ? 'pending' : cmd.action === 'create' ? 'recorded' : 'updated'
    }
    this.db
      .prepare(
        'INSERT INTO memory_events(memory_id,revision,actor_hash,operation_hash,request_hash,action,at,result) VALUES(?,?,?,?,?,?,?,?)'
      )
      .run(id, revision, who, op, hash, cmd.action, at, JSON.stringify(receipt))
    if (options.atomic?.(this.db, Object.freeze(receipt)) !== undefined)
      throw new MemoryError('invalid')
    this.mutationObserver?.({ action: cmd.action, record: item })
    changed()
    return receipt
  }

  private prepareChange(
    subject: MemorySubject,
    cmd: z.output<typeof command>,
    actor: MemoryWriter,
    at: number,
    importing: boolean
  ): MemoryRecord {
    let item: MemoryRecord
    if (cmd.action === 'create') {
      item = {
        ...subject,
        ...cmd.draft,
        id: randomUUID(),
        source: cmd.source,
        status: cmd.candidate ? 'candidate' : 'active',
        revision: 1,
        createdAt: at,
        updatedAt: at
      }
      if (item.source === 'inferred' && !cmd.candidate) throw new MemoryError('forbidden')
      if (cmd.candidate && (!item.key || (!cmd.evidence.length && !importing)))
        throw new MemoryError('invalid')
      if (actor.role === 'agent' && item.projectId !== actor.projectId)
        throw new MemoryError('forbidden')
      if (actor.role === 'patrol' && (!cmd.candidate || cmd.source !== 'inferred'))
        throw new MemoryError('forbidden')
      if (actor.role === 'desktop' && subject.ownerType === 'agent') {
        // Historical imports may belong to archived projects and detached global Agents.
        if (
          !this.db
            .prepare('SELECT 1 FROM agents WHERE id=? AND (project_id IS NULL OR project_id=?)')
            .get(subject.ownerId, item.projectId ?? null) ||
          (item.projectId &&
            !this.db.prepare('SELECT 1 FROM projects WHERE id=?').get(item.projectId))
        )
          throw new MemoryError('invalid')
      } else if (item.projectId && !validProject(this.db, item.projectId))
        throw new MemoryError('invalid')
      if (
        actor.role !== 'desktop' &&
        subject.ownerType === 'agent' &&
        !validAgent(this.db, subject.ownerId, item.projectId)
      )
        throw new MemoryError('invalid')
    } else {
      const row = this.db
        .prepare(
          "SELECT data FROM memories WHERE id=? AND owner_type=? AND owner_id=? AND status!='forgotten'"
        )
        .get(cmd.id, subject.ownerType, subject.ownerId)
      if (!row) throw new MemoryError('not_found')
      item = JSON.parse(String(row.data))
      if (actor.role === 'agent' && item.projectId !== actor.projectId)
        throw new MemoryError('forbidden')
      if (
        actor.role === 'patrol' &&
        (item.status !== 'candidate' ||
          cmd.action !== 'update' ||
          cmd.patch ||
          !cmd.evidence.length)
      )
        throw new MemoryError('forbidden')
      if (item.revision !== cmd.revision) throw new MemoryError('conflict')
      item.revision++
      item.updatedAt = at
      const remove = this.db.prepare('DELETE FROM memory_grants WHERE memory_id=?')
      switch (cmd.action) {
        case 'update':
          if (!cmd.patch && !cmd.evidence.length) throw new MemoryError('invalid')
          if (cmd.patch) {
            remove.run(item.id)
            if (
              item.ownerType === 'user' &&
              cmd.patch.content !== undefined &&
              cmd.patch.content !== item.content
            )
              suppress(this.db, { ...item, key: undefined }, at)
            if (cmd.replacementKey) {
              if (actor.role !== 'woo' && actor.role !== 'desktop')
                throw new MemoryError('forbidden')
              item.key = cmd.replacementKey
            }
            Object.assign(item, cmd.patch)
          }
          break
        case 'grant':
        case 'revoke': {
          const target = cmd.target.audience === 'global' ? '' : cmd.target.projectId
          if (cmd.action === 'grant') {
            if (
              item.status !== 'active' ||
              (item.expiresAt !== null && item.expiresAt <= at) ||
              (item.projectId && item.projectId !== target) ||
              (target && !validProject(this.db, target))
            )
              throw new MemoryError('forbidden')
            this.db
              .prepare(
                "INSERT INTO memory_grants VALUES(?,?,?,?,'local') ON CONFLICT(memory_id,target) DO UPDATE SET granted_at=excluded.granted_at,approved_revision=excluded.approved_revision"
              )
              .run(item.id, target, cmd.revision, at)
          } else if (
            !this.db
              .prepare('DELETE FROM memory_grants WHERE memory_id=? AND target=?')
              .run(item.id, target).changes
          )
            throw new MemoryError('not_found')
          break
        }
        case 'forget':
        case 'dismiss':
          if (cmd.action === 'dismiss' && item.status !== 'candidate')
            throw new MemoryError('conflict')
          if (item.ownerType === 'agent' && item.key)
            scrubForgottenMemoryGrowthRevisions(
              this.db,
              item.ownerId,
              item.key === 'index' ? 'memory_index' : 'memory_topic',
              item.key
            )
          suppress(this.db, item, at)
          remove.run(item.id)
          delete item.key
          item.content = ''
          item.title = 'Forgotten'
          item.status = 'forgotten'
          break
        default:
          if (
            item.status !==
            ({ archive: 'active', restore: 'archived', confirm: 'candidate' } as const)[cmd.action]
          )
            throw new MemoryError('conflict')
          if (cmd.action !== 'archive') {
            // A newer forget of the same fact can invalidate a previously queued candidate.
            const oldest = this.db
              .prepare(
                "SELECT data FROM memory_evidence WHERE memory_id=? ORDER BY json_extract(data,'$.at') LIMIT 1"
              )
              .get(item.id)
            checkSuppression(this.db, item, oldest ? [JSON.parse(String(oldest.data))] : [], false)
          }
          remove.run(item.id)
          item.status = cmd.action === 'archive' ? 'archived' : 'active'
      }
    }
    if (cmd.action === 'create' || cmd.action === 'update') {
      if (
        containsCredential(item.title) ||
        containsCredential(item.content) ||
        containsCredential(item.key ?? '')
      )
        throw new MemoryError('invalid')
      if (cmd.action === 'create' || cmd.patch?.content !== undefined || cmd.evidence.length)
        checkSuppression(
          this.db,
          item,
          cmd.evidence,
          actor.role === 'desktop' &&
            !importing &&
            (item.source === 'manual' || (item.ownerType === 'user' && cmd.action === 'update'))
        )
    }
    return item
  }
}
