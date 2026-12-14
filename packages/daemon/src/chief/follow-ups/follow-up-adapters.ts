import type { DatabaseSync } from 'node:sqlite'
import type { ChiefSettingsStore } from '../../settings/chief-settings-store.js'
import { getChiefWorkUpperBound, readChiefWorkChanges } from '../chief-work-changes.js'
import type { FollowUpsStore } from '../follow-ups-store.js'
import type { PatrolSettings, WorkChangeReader } from './follow-up-patrol.js'

const PAGE_SIZE = 200

export function createWorkChangeReader(db: DatabaseSync): WorkChangeReader {
  return {
    async readPage(range) {
      const page = readChiefWorkChanges(db, {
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

export const readUpperBound = (db: DatabaseSync) => (): number => getChiefWorkUpperBound(db)

/** "HH:MM" local time to a daily cron; an invalid value falls back to 09:00. */
export function dailyTimeToCron(time: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time)
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return '0 9 * * *'
  return `${Number(m[2])} ${Number(m[1])} * * *`
}

export function createPatrolSettingsReader(
  store: Pick<ChiefSettingsStore, 'get'>
): () => Promise<PatrolSettings> {
  return async () => {
    const s = store.get()
    return { enabled: s.dailyReviewEnabled, schedule: dailyTimeToCron(s.dailyReviewTime) }
  }
}

export function createFollowUpsReader(store: Pick<FollowUpsStore, 'read'>): () => Promise<string> {
  return async () => (await store.read({ kind: 'chief' })).content
}
