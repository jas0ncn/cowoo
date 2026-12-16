export type TimelineRowRef = readonly { readonly id: string }[]

export function findTimelineRowIndex(rows: readonly TimelineRowRef[], messageId: string): number {
  return rows.findIndex((row) => row.some((entry) => entry.id === messageId))
}

export interface TimelineScrollMetrics {
  readonly scrollTop: number
  readonly clientHeight: number
  readonly awayFromBottom: boolean
}

export function stableTimelineMetrics(
  previous: TimelineScrollMetrics,
  next: TimelineScrollMetrics
) {
  return previous.scrollTop === next.scrollTop &&
    previous.clientHeight === next.clientHeight &&
    previous.awayFromBottom === next.awayFromBottom
    ? previous
    : next
}
