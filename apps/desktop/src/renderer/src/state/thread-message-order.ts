import type { Message } from '@cowoo/shared'

type TimelineEntry = Pick<
  Message,
  | 'id'
  | 'status'
  | 'completedAt'
  | 'createdAt'
  | 'turnId'
  | 'turnAnchor'
  | 'senderType'
  | 'threadOrigin'
> & {
  messageIndex: number
  isSilentTurn: boolean
}

export function isSilentCompletedTurn(message: Message | undefined): boolean {
  return (
    message?.turnAnchor === true &&
    message.status === 'done' &&
    !message.content.trim() &&
    !Object.values(message.activity ?? {}).some(Boolean)
  )
}

export function groupTimelineMessages(
  order: readonly TimelineEntry[],
  pendingHandoffSources?: ReadonlySet<string>
): TimelineEntry[][] {
  const groups: TimelineEntry[][] = []
  const live: TimelineEntry[][] = []
  const completed = new Map(
    order.filter((e) => e.turnAnchor && e.status === 'done').map((e) => [e.id, e])
  )
  const publishedTurns = new Set(order.flatMap(({ turnId }) => (turnId ? [turnId] : [])))
  for (const entry of order) {
    if (entry.senderType === 'system') {
      if (entry.threadOrigin) groups.push([entry])
      continue
    }
    if (entry.turnAnchor) {
      if (entry.status === 'streaming') live.push([entry])
      else if (
        entry.status !== 'done' ||
        (!publishedTurns.has(entry.id) &&
          (!entry.isSilentTurn || pendingHandoffSources?.has(entry.id)))
      )
        groups.push([entry])
      continue
    }
    // Attach completion metadata once so unread tracking keeps its turn checkpoint.
    const anchor = entry.turnId ? completed.get(entry.turnId) : undefined
    if (anchor) completed.delete(anchor.id)
    groups.push(anchor ? [anchor, entry] : [entry])
  }
  // Standalone failure and activity rows belong where work finished.
  function rowTime(row: TimelineEntry[]) {
    const last = row.at(-1)!
    return last.turnAnchor ? (last.completedAt ?? last.createdAt) : last.createdAt
  }
  groups.sort((a, b) => rowTime(a) - rowTime(b))
  return groups.concat(live)
}
const orders = new WeakMap<readonly Message[], TimelineEntry[]>()

export function messageOrder(messages: readonly Message[]) {
  let order = orders.get(messages)
  if (!order) {
    order = messages.map((message, messageIndex) => ({
      id: message.id,
      status: message.status,
      completedAt: message.completedAt,
      createdAt: message.createdAt,
      turnId: message.turnId,
      turnAnchor: message.turnAnchor,
      senderType: message.senderType,
      threadOrigin: message.threadOrigin,
      messageIndex,
      isSilentTurn: isSilentCompletedTurn(message)
    }))
    orders.set(messages, order)
  }
  return order
}

// Content-only batches keep the virtualizer's key sequence and measured positions valid.
export function reuseMessageOrder(previous: readonly Message[], next: readonly Message[]) {
  const order = orders.get(previous)
  if (order) orders.set(next, order)
}
