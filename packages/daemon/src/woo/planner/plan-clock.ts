import type { WooPlan } from '@cowoo/shared'

const day = 86400000

// Use a UTC calendar for wall times so host-zone changes cannot move a subscription.
export function nextOccurrence(item: WooPlan, now: number) {
  const rule = item.recurrence
  if (!rule || item.anchorAt === null) return null
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: item.timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23'
  })
  const wall = (ms: number) => {
    const parts = Object.fromEntries(format.formatToParts(ms).map((p) => [p.type, Number(p.value)]))
    return Date.UTC(
      parts.year!,
      parts.month! - 1,
      parts.day!,
      parts.hour!,
      parts.minute!,
      parts.second!,
      ms % 1000
    )
  }
  const local = wall(now)
  const anchor = wall(item.anchorAt)
  const today = new Date(local)
  // A missing local hour moves forward by the DST gap. Use the first repeated hour.
  const instant = (target: number) => {
    const candidates = [target - day, target + day].map((sample) => target + sample - wall(sample))
    return Math.min(...candidates.filter((ms) => wall(ms) >= target))
  }
  for (let i = 0; i < 9; i++) {
    let target = Math.floor(local / day) * day + (anchor % day) + i * day
    if (rule === 'monthly') {
      const last = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + i + 1, 0))
      last.setUTCDate(Math.min(last.getUTCDate(), new Date(anchor).getUTCDate()))
      target = last.getTime() + (anchor % day)
    }
    const weekday = new Date(target).getUTCDay()
    if (rule === 'weekdays' && (weekday === 0 || weekday === 6)) continue
    if (rule === 'weekly' && weekday !== new Date(anchor).getUTCDay()) continue
    const at = instant(target)
    if (Number.isFinite(at) && at > now) return at
  }
  throw new Error('Cannot resolve the next occurrence.')
}
