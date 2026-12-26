import { randomUUID } from 'node:crypto'
import type { DaemonWsEvent, Message, WooPlan } from '@cowoo/shared'
import { storeWooPatrolUpdate } from '../woo-owner-messages.js'
import { activePlanScope, audiblePlan } from './plan-scope.js'
import { nextOccurrence } from './plan-clock.js'
import type { PlanStore } from './plan-store.js'

export function advancePlan(item: WooPlan, now: number) {
  const next = nextOccurrence(item, now)
  item.snoozedUntil = null
  item.lastAdvanceAt = null
  if (next === null) item.status = 'completed'
  else item.dueAt = next
}

export function publishOccurrence(
  store: PlanStore,
  item: WooPlan,
  scheduled: number,
  content: string
) {
  const id = randomUUID()
  store.db
    .prepare(
      'INSERT INTO woo_notifications(occurrence,plan_id,message_id,scheduled_at,delivered_at) VALUES(?,?,?,?,?)'
    )
    .run([item.id, item.revision, scheduled].join('/'), item.id, id, scheduled, store.now())
  return storeWooPatrolUpdate(store.db, content, id)
}

export class ReminderService {
  private timer?: ReturnType<typeof setTimeout>
  private stopped = true
  constructor(
    private store: PlanStore,
    private broadcast: (event: DaemonWsEvent) => void
  ) {}
  start() {
    this.stopped = false
    this.reschedule()
  }
  stop() {
    this.stopped = true
    clearTimeout(this.timer)
  }
  reschedule() {
    if (this.stopped) return
    clearTimeout(this.timer)
    // Restoring an archived task does not emit a plan change.
    const row = this.store.db
      .prepare(
        `SELECT min(CASE WHEN ${activePlanScope} THEN wake_at ELSE ? END) AS wake FROM woo_plans WHERE kind='reminder' AND ${audiblePlan}`
      )
      .get(this.store.now() + 30000)
    if (typeof row?.wake !== 'number') return
    this.timer = setTimeout(
      () => {
        try {
          this.tick()
        } catch (error) {
          console.error('Woo reminder failed', error)
          this.timer = setTimeout(() => this.reschedule(), 30000)
          this.timer.unref()
          return
        }
        this.reschedule()
      },
      Math.max(10, Math.min(30000, row.wake - this.store.now()))
    )
    this.timer.unref()
  }
  tick() {
    const now = this.store.now()
    const rows = this.store.db
      .prepare(
        `SELECT data,wake_at FROM woo_plans WHERE kind='reminder' AND ${audiblePlan} AND wake_at<=? AND ${activePlanScope} ORDER BY wake_at LIMIT 30`
      )
      .all(now)
    for (const row of rows) {
      const input = JSON.parse(String(row.data)) as WooPlan
      const due = input.snoozedUntil ?? input.dueAt!
      const early = now < due
      const at = Number(row.wake_at)
      const stamp = new Intl.DateTimeFormat('sv-SE', {
        timeZone: input.timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        timeZoneName: 'shortOffset'
      }).format(due)
      const detail = input.description.trim()
      const text = ['🔔 ' + input.title, stamp, detail !== input.title.trim() && detail]
        .filter(Boolean)
        .join('\n\n')
      const messages: Message[] = []
      this.store.change(input.id, input.revision, early ? 'advance' : 'delivered', (item) => {
        const message = publishOccurrence(this.store, item, at, text)
        messages.push(message)
        item.snoozedUntil = null
        if (early) item.lastAdvanceAt = due
        else advancePlan(item, now)
        return message.id
      })
      for (const message of messages) {
        this.broadcast({ kind: 'message_created', message })
        this.broadcast({ kind: 'message_updated', message })
      }
    }
  }
}
