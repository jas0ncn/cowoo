import { createHash } from 'node:crypto'

export interface FollowUpItem {
  /** Stable across edits of the body: derived from the heading only. */
  readonly id: string
  readonly title: string
  readonly body: string
  /** SHA-1 of the body; a change means the item must be re-read. */
  readonly fingerprint: string
  readonly paused: boolean
  /** Earliest explicit review time found in the next-step line, if any. */
  readonly dueAt: number | null
  /** True when the time had no zone or no clock time and was interpreted locally. */
  readonly dueAmbiguous: boolean
  /** Stable key of this item and due time; used to remind only once. */
  readonly dueKey: string | null
}

const NEXT_LABEL = /^\s*[-*]?\s*(?:next(?: step)?|due|review|下一步|复核)\s*[:：]/i
const PAUSE_LABEL = /^\s*[-*]?\s*(?:paused\b|(?:已)?暂停(?=\s|[:：]|$))/i
const CANCEL_LABEL = /^\s*[-*]?\s*(?:cancel(?:l)?ed|已取消|取消)\s*[:：]?/i
const DATE_TIME = /(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?\s?(Z|[+-]\d{2}:?\d{2})?/g
const DEFAULT_HOUR = 9

function slug(title: string): string {
  const base = title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return base || createHash('sha1').update(title).digest('hex').slice(0, 8)
}

function parseDue(line: string): { at: number; ambiguous: boolean } | null {
  let best: { at: number; ambiguous: boolean } | null = null
  for (const m of line.matchAll(DATE_TIME)) {
    const [, y, mo, d, h, mi, zone] = m
    const hasTime = h !== undefined
    let at: number
    if (zone) {
      const z =
        zone === 'Z' ? 'Z' : zone.length === 5 ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone
      at = Date.parse(`${y}-${mo}-${d}T${h ?? '09'}:${mi ?? '00'}:00${z}`)
    } else {
      at = new Date(
        Number(y),
        Number(mo) - 1,
        Number(d),
        Number(h ?? DEFAULT_HOUR),
        Number(mi ?? 0)
      ).getTime()
    }
    if (Number.isNaN(at)) continue
    const ambiguous = !zone || !hasTime
    if (!best || at < best.at) best = { at, ambiguous }
  }
  return best
}

/** Tolerant parse: headings are human-editable, so unknown shapes yield no due time, never throw. */
export function parseFollowUps(markdown: string): readonly FollowUpItem[] {
  const items: FollowUpItem[] = []
  const seen = new Map<string, number>()
  let title: string | null = null
  let lines: string[] = []
  const flush = (): void => {
    if (title === null) return
    const body = lines.join('\n').trim()
    const count = (seen.get(slug(title)) ?? 0) + 1
    seen.set(slug(title), count)
    const id = count === 1 ? slug(title) : `${slug(title)}-${count}`
    const cancelled = lines.some((l) => CANCEL_LABEL.test(l))
    const paused = cancelled || lines.some((l) => PAUSE_LABEL.test(l))
    const due = paused ? null : parseDue(lines.filter((l) => NEXT_LABEL.test(l)).join('\n'))
    items.push({
      id,
      title,
      body,
      fingerprint: createHash('sha1').update(body).digest('hex'),
      paused,
      dueAt: due?.at ?? null,
      dueAmbiguous: due?.ambiguous ?? false,
      dueKey: due ? `${id}@${new Date(due.at).toISOString()}` : null
    })
  }
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading) {
      flush()
      title = heading[1]!
      lines = []
    } else if (title !== null) {
      lines.push(line)
    }
  }
  flush()
  return items
}
