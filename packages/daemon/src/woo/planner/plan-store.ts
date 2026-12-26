import { activePlanScope } from './plan-scope.js'
import { randomUUID } from 'node:crypto'
import {
  WooPlanSchema,
  type WooPlan,
  type WooPlanInput,
  type WooPlanEdit,
  type WooPlanTransition
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from '../../db/row-mappers.js'
import { containsCredential } from '../profile-file-access.js'
import { getWooDispatchTarget } from '../woo-work.js'
import { readWooDispatchReceipt } from '../woo-work-dispatch.js'
import { WOO_STORAGE_PROJECT_ID } from '../woo-identity.js'

const decode = (row: Record<string, unknown>) => JSON.parse(String(row.data)) as WooPlan
const closed = (item: WooPlan) => ['completed', 'cancelled'].includes(item.status)
export class PlanStore {
  constructor(
    readonly db: DatabaseSync,
    readonly now = () => Date.now(),
    private onChanged?: () => void
  ) {}
  get(id: string) {
    const row = this.db.prepare('SELECT data FROM woo_plans WHERE id=?').get(id)
    if (!row) throw new Error('Unknown Woo item.')
    return decode(row)
  }
  list(kind?: WooPlan['kind'], status?: WooPlan['status'], offset = 0, limit = 50) {
    return this.db
      .prepare(`SELECT data FROM woo_plans WHERE ($kind IS NULL OR kind=$kind)
   AND CASE WHEN $status IS NULL THEN status NOT IN ('completed','cancelled') ELSE status=$status END
   ORDER BY wake_at NULLS LAST,id LIMIT $limit OFFSET $offset`)
      .all({ kind: kind ?? null, status: status ?? null, limit, offset })
      .map(decode)
  }
  linkedTo(projectIds: string[], now: number) {
    if (!projectIds.length) return []
    return this.db
      .prepare(`SELECT data FROM woo_plans WHERE kind='follow_up' AND status IN ('active','waiting')
      AND json_extract(data,'$.projectId') IN (SELECT value FROM json_each(?))
      AND coalesce(json_extract(data,'$.snoozedUntil'),0)<=? AND ${activePlanScope}
      ORDER BY wake_at NULLS LAST,id LIMIT 20`)
      .all(JSON.stringify(projectIds), now)
      .map(decode)
  }
  history(id: string) {
    return this.db
      .prepare(
        'SELECT revision,at,action,detail FROM woo_plan_events WHERE plan_id=? ORDER BY revision DESC LIMIT 100'
      )
      .all(id)
  }
  private validate(item: WooPlan) {
    WooPlanSchema.parse(item)
    if (containsCredential(item.title + '\n' + item.description))
      throw new Error('Credentials are not allowed.')
    if (item.kind !== 'follow_up' && item.dueAt === null)
      throw new Error('Provide dueAt in Unix milliseconds.')
    if (item.kind === 'follow_up' && (item.recurrence || item.advanceMinutes))
      throw new Error('Use nextCheckAt for follow-ups.')
    if (item.advanceMinutes && item.kind !== 'reminder')
      throw new Error('Advance alerts require a reminder.')
    if (item.kind !== 'follow_up' && item.nextCheckAt !== null)
      throw new Error('Only follow-ups have checks.')
    if (
      item.projectId &&
      (item.projectId === WOO_STORAGE_PROJECT_ID ||
        !this.db
          .prepare('SELECT 1 FROM projects WHERE id=? AND archived_at IS NULL')
          .get(item.projectId))
    )
      throw new Error('Project unavailable.')
    if (item.threadId || item.agentId || item.dispatchId) {
      if (!item.projectId || !item.threadId) throw new Error('Provide projectId and threadId.')
      const target = getWooDispatchTarget(this.db, {
        projectId: item.projectId,
        threadId: item.threadId,
        agentId: item.agentId ?? undefined
      })
      if (!target || target.archived || (item.agentId && !target.recipient))
        throw new Error('Invalid task or recipient.')
      if (item.dispatchId) {
        const receipt = readWooDispatchReceipt(this.db, item.dispatchId)
        if (!receipt || receipt.threadId !== item.threadId || receipt.agentId !== item.agentId)
          throw new Error('Invalid dispatch link.')
      }
    }
  }
  create(input: WooPlanInput, source: WooPlan['source'], sourceMessageId: string | null) {
    const { operationKey, ...fields } = input
    const key = JSON.stringify([source, sourceMessageId, operationKey])
    return withTransaction(this.db, () => {
      const prior = this.db
        .prepare('SELECT data,input_json FROM woo_plans WHERE creation_key=?')
        .get(key)
      const payload = JSON.stringify(fields)
      if (prior) {
        if (prior.input_json !== payload)
          throw new Error('Operation key reused with different input.')
        return decode(prior)
      }
      const now = this.now()
      const item: WooPlan = {
        ...fields,
        id: randomUUID(),
        source,
        sourceMessageId,
        status: 'active',
        revision: 1,
        createdAt: now,
        updatedAt: now,
        snoozedUntil: null,
        lastCheckAt: null,
        lastProgress: '',
        lastInquiryAt: null,
        anchorAt: fields.dueAt,
        lastAdvanceAt: null
      }
      if (item.kind === 'follow_up' && item.nextCheckAt === null && item.source !== 'dispatch') {
        item.nextCheckAt = Math.min(item.dueAt ?? Infinity, this.now() + 86400000)
      }
      limitAutomaticCheck(item, now, true)
      this.validate(item)
      this.db
        .prepare('INSERT INTO woo_plans(id,creation_key,input_json,data) VALUES(?,?,?,?)')
        .run(item.id, key, payload, JSON.stringify(item))
      this.event(item, 'created', item.title)
      return item
    })
  }
  private event(item: WooPlan, action: string, detail: string) {
    this.db
      .prepare('INSERT INTO woo_plan_events VALUES(?,?,?,?,?)')
      .run(item.id, item.revision, item.updatedAt, action, detail)
    if (this.onChanged) queueMicrotask(this.onChanged)
  }
  change(id: string, revision: number, action: string, apply: (item: WooPlan) => string) {
    return withTransaction(this.db, () => {
      const item = this.get(id)
      if (item.revision !== revision) throw new Error('Revision conflict. Reload before retrying.')
      const repeatAlert =
        action === 'snooze' &&
        item.kind === 'reminder' &&
        item.status === 'completed' &&
        this.db
          .prepare(
            "SELECT 1 FROM woo_plan_events WHERE plan_id=? AND revision=? AND action='delivered'"
          )
          .get(item.id, item.revision)
      if (closed(item) && !repeatAlert) throw new Error('Item already closed.')
      const detail = apply(item)
      item.updatedAt = this.now()
      if (['reviewed', 'inquiry', 'progress'].includes(action))
        limitAutomaticCheck(item, item.updatedAt)
      item.revision++
      WooPlanSchema.parse(item)
      this.db.prepare('UPDATE woo_plans SET data=? WHERE id=?').run(JSON.stringify(item), id)
      this.event(item, action, detail)
      return item
    })
  }
  edit({ id, revision, changes }: WooPlanEdit) {
    return this.change(id, revision, 'updated', (item) => {
      const rescheduled = (['dueAt', 'nextCheckAt', 'timeZone'] as const).some(
        (key) => changes[key] !== undefined && changes[key] !== item[key]
      )
      Object.assign(item, changes)
      if (rescheduled) {
        limitAutomaticCheck(item, this.now(), true)
        item.snoozedUntil = null
        item.anchorAt = item.dueAt
        item.lastAdvanceAt = null
      }
      this.validate(item)
      return JSON.stringify(changes)
    })
  }
  transition({ id, revision, action, until }: WooPlanTransition) {
    return this.change(id, revision, action, (item) => {
      if (action === 'snooze') {
        if (!until || until <= this.now() || item.status === 'paused')
          throw new Error('Snooze requires a future time and active item.')
        if (item.status === 'completed') item.status = 'active'
        if (item.kind !== 'follow_up' && item.dueAt !== null && until <= item.dueAt)
          throw new Error('Choose a time after the scheduled alert.')
        item.snoozedUntil = until
      } else {
        if (action === 'resume' && item.status !== 'paused')
          throw new Error('Only paused items can resume.')
        item.status = (
          { pause: 'paused', resume: 'active', cancel: 'cancelled', complete: 'completed' } as const
        )[action]
      }
      return String(until ?? item.status)
    })
  }
}

function limitAutomaticCheck(item: WooPlan, now: number, scheduling = false) {
  if (
    item.kind === 'follow_up' &&
    item.dueAt !== null &&
    (scheduling || item.dueAt > now) &&
    (scheduling || item.nextCheckAt !== null)
  ) {
    item.nextCheckAt = Math.min(item.nextCheckAt ?? Infinity, item.dueAt)
  }
}
