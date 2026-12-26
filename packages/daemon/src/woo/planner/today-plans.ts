import { activePlanScope } from './plan-scope.js'
import type { WooPlan } from '@cowoo/shared'
import type { PlanStore } from './plan-store.js'

// A check is Woo's responsibility. Only an actual deadline can become overdue.
export function todayPlans(store: PlanStore) {
  const now = store.now()
  const end = new Date(now)
  end.setHours(24, 0, 0, 0)
  const rows = store.db
    .prepare(`WITH upcoming AS (
    SELECT id,data,json_extract(data,'$.dueAt') AS deadline,
      coalesce(json_extract(data,'$.snoozedUntil'),CASE WHEN kind='follow_up'
      THEN json_extract(data,'$.nextCheckAt') ELSE json_extract(data,'$.dueAt') END) AS check_at
    FROM woo_plans WHERE status IN ('active','waiting')
    AND ${activePlanScope}
    AND json_extract(data,'$.notifyPolicy')<>'silent'
    AND coalesce(json_extract(data,'$.snoozedUntil'),0)<=$now
  )
  SELECT data FROM upcoming WHERE deadline<$end OR check_at<$end
  ORDER BY CASE WHEN deadline<$now THEN 0 WHEN deadline<$end THEN 1 ELSE 2 END,
    json_extract(data,'$.priority')='high' DESC,
    CASE WHEN deadline<$end THEN deadline ELSE check_at END,id LIMIT 13`)
    .all({ now, end: end.getTime() })
  return {
    items: rows.slice(0, 12).map((row) => JSON.parse(String(row.data)) as WooPlan),
    more: rows.length > 12
  }
}
