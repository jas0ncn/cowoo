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
      enabled: s.dailyReviewEnabled,
      ...(s.initiative && { initiative: s.initiative }),
      schedule: dailyTimeToCron(s.dailyReviewTime)
    }
  }
}

export interface FollowUpItem {
  id: string
  title: string
  dueAt: number
  deadline?: number | null
  dueKey: string
  description?: string
  revision?: number
}
export function createFollowUpsReader(store: PlanStore) {
  return async (): Promise<FollowUpItem[]> =>
    store.db
      .prepare(
        `SELECT id,wake_at FROM woo_plans WHERE kind='follow_up' AND status IN ('active','waiting') AND wake_at IS NOT NULL AND ${activePlanScope} ORDER BY wake_at LIMIT 100`
      )
      .all()
      .map((row) => {
        const item = store.get(String(row.id))
        return {
          ...item,
          deadline: item.dueAt,
          dueAt: Number(row.wake_at),
          dueKey: item.id + '/' + row.wake_at
        }
      })
}
