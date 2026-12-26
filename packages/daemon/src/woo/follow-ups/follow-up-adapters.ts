import type { WooPlan } from '@cowoo/shared'
import { activePlanScope } from '../planner/plan-scope.js'
import type { DatabaseSync } from 'node:sqlite'
import type { WooSettingsStore } from '../../settings/woo-settings-store.js'
import { getWooWorkUpperBound, readWooWorkChanges } from '../woo-work-changes.js'
import type { PlanStore } from '../planner/plan-store.js'
import type { PatrolSettings, WorkChangeReader } from './follow-up-patrol.js'

const PAGE_SIZE = 200

export function createWorkChangeReader(db: DatabaseSync): WorkChangeReader {
  return {
    async readPage(range) {
      const page = readWooWorkChanges(db, {
        after: range.after,
        through: range.through,
        limit: PAGE_SIZE
      })
      return {
        changes: page.changes.map((c) => ({
          ref: 'messageId' in c ? c.messageId : 'handoffId' in c ? c.handoffId : c.link,
          projectId: c.projectId,
          detail: c
        })),
        nextAfter: page.nextAfter,
        done: page.done
      }
    }
  }
}

export const readUpperBound = (db: DatabaseSync) => (): number => getWooWorkUpperBound(db)

/** "HH:MM" local time to a daily cron; an invalid value falls back to 09:00. */
export function dailyTimeToCron(time: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time)
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return '0 9 * * *'
  return `${Number(m[2])} ${Number(m[1])} * * *`
}

export function createPatrolSettingsReader(
  store: Pick<WooSettingsStore, 'get'>
): () => Promise<PatrolSettings> {
  return async () => {
    const s = store.get()
    return {
      enabled: s.dailyReviewEnabled && Boolean(s.engine),
      ...(s.initiative && { initiative: s.initiative }),
      schedule: dailyTimeToCron(s.dailyReviewTime)
    }
  }
}

export type FollowUpItem = Pick<WooPlan, 'id' | 'title'> &
  Partial<
    Pick<WooPlan, 'description' | 'revision' | 'projectId' | 'threadId' | 'agentId' | 'dispatchId'>
  > & {
    dueAt: number
    deadline?: number | null
    dueKey: string
  }
export function createFollowUpsReader(store: PlanStore) {
  return async (
    handled: Readonly<Record<string, number>> = {},
    deadlines: Readonly<Record<string, number>> = {}
  ): Promise<FollowUpItem[]> =>
    store.db
      .prepare(
        `WITH waiting AS MATERIALIZED (SELECT key AS plan_id,value AS until FROM json_each($deadlines))
        SELECT id,wake_at,data,id || '/' || revision || '/' || wake_at AS due_key
        FROM woo_plans LEFT JOIN waiting ON waiting.plan_id=woo_plans.id WHERE kind='follow_up' AND status IN ('active','waiting') AND wake_at IS NOT NULL AND ${activePlanScope}
        AND due_key NOT IN (SELECT key FROM json_each($handled))
        ORDER BY max(wake_at,coalesce(waiting.until,0)),id LIMIT 100`
      )
      .all({ handled: JSON.stringify(handled), deadlines: JSON.stringify(deadlines) })
      .map((row) => {
        const item = JSON.parse(String(row.data)) as ReturnType<PlanStore['get']>
        return {
          ...item,
          deadline: item.dueAt,
          dueAt: Number(row.wake_at),
          dueKey: String(row.due_key)
        }
      })
}

// Only an unchanged plan revision and wake time can match a previously handled review after restart.
export function retainScheduledChecks(store: PlanStore, handled: Readonly<Record<string, number>>) {
  const rows = store.db
    .prepare(`SELECT j.key,j.value FROM json_each(?) j
 JOIN woo_plans p ON p.id=substr(j.key,1,instr(j.key,'/')-1)
 WHERE p.kind='follow_up' AND p.status IN ('active','waiting','paused')
 AND j.key=p.id || '/' || p.revision || '/' || p.wake_at`)
    .all(JSON.stringify(handled))
  return Object.fromEntries(rows.map((row) => [String(row.key), Number(row.value)]))
}
