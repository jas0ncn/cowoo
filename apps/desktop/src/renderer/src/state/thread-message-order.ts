import type { Message } from '@cowoo/shared'

type TimelineEntry = Pick<
  Message,
  'id' | 'createdAt' | 'turnId' | 'turnAnchor' | 'senderType' | 'threadOrigin'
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
  const anchors = new Map(
    order.filter((entry) => entry.turnAnchor).map((entry) => [entry.id, entry])
  )
  const publishedTurns = new Set(order.flatMap(({ turnId }) => (turnId ? [turnId] : [])))
  let previousTurnId: string | undefined
  let previousPublicGroup: TimelineEntry[] | undefined

  for (const entry of order) {
    if (entry.senderType === 'system') {
      if (entry.threadOrigin) groups.push([entry])
      continue
    }
    if (entry.turnAnchor) {
      if (
        !publishedTurns.has(entry.id) &&
        (!entry.isSilentTurn || pendingHandoffSources?.has(entry.id))
      ) {
        groups.push([entry])
      }
      continue
    }

    if (entry.turnId && entry.turnId === previousTurnId && previousPublicGroup) {
      previousPublicGroup.push(entry)
      continue
    }

    const anchor = entry.turnId ? anchors.get(entry.turnId) : undefined
    if (anchor) anchors.delete(anchor.id)
    previousTurnId = entry.turnId
    previousPublicGroup = anchor ? [anchor, entry] : [entry]
    groups.push(previousPublicGroup)
  }

  return groups
}
const orders = new WeakMap<readonly Message[], TimelineEntry[]>()

export function messageOrder(messages: readonly Message[]) {
  let order = orders.get(messages)
  if (!order) {
    order = messages.map((message, messageIndex) => ({
      id: message.id,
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
