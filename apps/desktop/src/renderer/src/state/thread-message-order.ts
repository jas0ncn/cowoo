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
  | 'senderAgentId'
  | 'replyToMessageId'
  | 'quote'
  | 'content'
  | 'threadOrigin'
  | 'discussionNotice'
  | 'agentSwitchNotice'
> & {
  messageIndex: number
  isSilentTurn: boolean
}

export function isSilentCompletedTurn(message: Message | undefined): boolean {
  return (
    message?.turnAnchor === true &&
    message.status === 'done' &&
    !message.content.trim() &&
    (Boolean(message.discussionId) || !Object.values(message.activity ?? {}).some(Boolean))
  )
}

export function isLiveAgentTurn(message: Pick<Message, 'senderType' | 'status' | 'turnAnchor'>) {
  return (
    message.senderType === 'agent' && message.status === 'streaming' && message.turnAnchor === true
  )
}

export function continuesAgentMessages(previous?: TimelineEntry[], current?: TimelineEntry[]) {
  const a = previous?.at(-1)
  const b = current?.at(-1)
  return Boolean(
    a?.senderAgentId &&
    a.senderAgentId === b?.senderAgentId &&
    a.turnId === b.turnId &&
    a.senderType === 'agent' &&
    b.senderType === 'agent' &&
    !a.turnAnchor &&
    !b.turnAnchor &&
    a.status === 'done' &&
    b.status === 'done'
  )
}

export function groupTimelineMessages(
  order: readonly TimelineEntry[],
  pendingHandoffSources?: ReadonlySet<string>,
  includeLiveAgentTurns = true
): TimelineEntry[][] {
  const groups: TimelineEntry[][] = []
  const live: TimelineEntry[][] = []
  const completed = new Map(
    order.filter((e) => e.turnAnchor && e.status === 'done').map((e) => [e.id, e])
  )
  const publishedTurns = new Set(order.flatMap(({ turnId }) => (turnId ? [turnId] : [])))
  for (const entry of order) {
    if (entry.senderType === 'system') {
      if (entry.threadOrigin || entry.discussionNotice || entry.agentSwitchNotice) {
        groups.push([entry])
      }
      continue
    }
    if (entry.turnAnchor) {
      if (entry.status === 'streaming') {
        if (includeLiveAgentTurns || !isLiveAgentTurn(entry)) live.push([entry])
      } else if (
        entry.status === 'error' ||
        (entry.status === 'done' &&
          !publishedTurns.has(entry.id) &&
          (!entry.isSilentTurn || pendingHandoffSources?.has(entry.id)))
      )
        groups.push([entry])
      continue
    }
    groups.push([entry])
  }
  // Standalone failure and activity rows belong where work finished.
  function rowTime(row: TimelineEntry[]) {
    const last = row.at(-1)!
    return last.turnAnchor ? (last.completedAt ?? last.createdAt) : last.createdAt
  }
  groups.sort((a, b) => rowTime(a) - rowTime(b))
  // Keep old duplicate IDs accessible when a quote, reply or confirmation points to them.
  const referenced = new Set(pendingHandoffSources)
  for (const item of order) {
    if (item.replyToMessageId) referenced.add(item.replyToMessageId)
    for (const part of item.quote?.parts ?? []) referenced.add(part.messageId)
  }
  const visible = groups.filter((row, index) => {
    const current = row.at(-1)!
    const previous = groups[index - 1]?.at(-1)
    return !(
      current.turnId &&
      previous?.turnId === current.turnId &&
      continuesAgentMessages(groups[index - 1], row) &&
      current.replyToMessageId === previous.replyToMessageId &&
      current.content === previous.content &&
      !referenced.has(current.id)
    )
  })
  // Attach each completion to its last visible publication, keeping the unread checkpoint.
  for (let index = visible.length - 1; index >= 0; index -= 1) {
    const row = visible[index]!
    const turnId = row[0]!.turnId
    const anchor = turnId ? completed.get(turnId) : undefined
    if (!anchor) continue
    row.unshift(anchor)
    completed.delete(anchor.id)
  }
  const rows = visible.concat(live)
  const targets = new Set(rows.map(([entry]) => entry?.turnId ?? entry?.id))
  const notices = new Map<string, TimelineEntry[]>()
  const remaining = rows.filter((row) => {
    const turn = row[0]?.agentSwitchNotice?.turnId
    if (!turn || !targets.has(turn)) {
      return true
    }
    notices.set(turn, row)
    return false
  })
  return remaining.flatMap((row) => {
    const entry = row[0]!
    const turn = entry.turnId ?? entry.id
    const notice = notices.get(turn)
    notices.delete(turn)
    return notice ? [notice, row] : [row]
  })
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
      senderAgentId: message.senderAgentId,
      replyToMessageId: message.replyToMessageId,
      quote: message.quote,
      content: message.turnId ? message.content : '',
      threadOrigin: message.threadOrigin,
      discussionNotice: message.discussionNotice,
      agentSwitchNotice: message.agentSwitchNotice,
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
