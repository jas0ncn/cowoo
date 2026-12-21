import type { WooPlan } from '@cowoo/shared'

export function initialPlanSchedule(kind: WooPlan['kind'] | undefined, now: Date) {
  if (!kind || kind === 'follow_up') return { at: now.getTime() + 3600000, repeat: 'once' }
  const next = new Date(now)
  next.setHours(9, 0, 0, 0)
  if (kind === 'reminder') next.setDate(next.getDate() + 1)
  else {
    const days = (8 - next.getDay()) % 7
    next.setDate(next.getDate() + (days || (next <= now ? 7 : 0)))
  }
  return { at: next.getTime(), repeat: kind === 'briefing' ? 'weekly' : 'once' }
}
