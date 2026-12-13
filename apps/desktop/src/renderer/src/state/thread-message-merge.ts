import {
  applyUnifiedAgentEventToMessage,
  type DaemonWsEvent,
  type Message,
  type MessageStep
} from '@cowoo/shared'

type AgentWsEvent = Extract<DaemonWsEvent, { kind: 'agent_event' }>

export interface PendingMessageLoad {
  readonly controller: AbortController
  readonly authoritativeIds: Set<string>
  readonly streamedIds: Set<string>
  readonly unmatchedAgentEvents: AgentWsEvent[]
}

export class ThreadLoadTracker {
  private readonly latest = new Map<string, PendingMessageLoad>()
  private readonly activeLoads = new Map<string, Set<PendingMessageLoad>>()

  begin(threadId: string): PendingMessageLoad {
    const tracker: PendingMessageLoad = {
      controller: new AbortController(),
      authoritativeIds: new Set(),
      streamedIds: new Set(),
      unmatchedAgentEvents: []
    }

    this.latest.set(threadId, tracker)
    let set = this.activeLoads.get(threadId)
    if (!set) {
      set = new Set()
      this.activeLoads.set(threadId, set)
    }
    set.add(tracker)
    return tracker
  }

  finish(threadId: string, tracker: PendingMessageLoad): boolean {
    const set = this.activeLoads.get(threadId)
    if (set) {
      set.delete(tracker)
      if (set.size === 0) this.activeLoads.delete(threadId)
    }

    if (this.latest.get(threadId) !== tracker) return false
    this.latest.delete(threadId)
    return true
  }

  evict(threadId: string): void {
    const loads = this.activeLoads.get(threadId)
    this.latest.delete(threadId)
    this.activeLoads.delete(threadId)
    for (const load of loads ?? []) load.controller.abort()
  }

  recordAuthoritative(threadId: string, messageId: string): void {
    const set = this.activeLoads.get(threadId)
    if (!set) return
    for (const tracker of set) tracker.authoritativeIds.add(messageId)
  }

  recordAgentEvent(event: AgentWsEvent, appliedToExisting: boolean): void {
    const set = this.activeLoads.get(event.threadId)
    if (!set) return
    for (const tracker of set) {
      if (appliedToExisting) tracker.streamedIds.add(event.messageId)
      else tracker.unmatchedAgentEvents.push(event)
    }
  }
}

function stepTextSize(step: MessageStep): number {
  if (step.kind === 'tool') return step.output ? step.output.length : 0
  return step.text.length
}

function streamingProgress(message: Message): readonly [number, number, number, number] {
  let completedTools = 0
  let textAndOutputLength = message.content.length

  for (const step of message.steps) {
    if (step.kind === 'tool' && step.status !== 'running') completedTools += 1
    textAndOutputLength += stepTextSize(step)
  }
  return [message.steps.length, completedTools, textAndOutputLength, message.usage ? 1 : 0]
}

function isStreamingMessageAhead(candidate: Message, baseline: Message): boolean {
  const a = streamingProgress(candidate)
  const b = streamingProgress(baseline)

  for (let i = 0; i < a.length; i += 1) {
    if (a[i]! !== b[i]!) return a[i]! > b[i]!
  }
  return false
}

function sameTerminalSnapshot(a: Message, b: Message): boolean {
  return (
    a.status === b.status &&
    a.completedAt === b.completedAt &&
    a.content === b.content &&
    a.steps.length === b.steps.length &&
    a.resumeFailure === b.resumeFailure &&
    a.nativeTurnId === b.nativeTurnId &&
    a.steerStatus === b.steerStatus &&
    a.turnPending === b.turnPending &&
    a.canFork === b.canFork
  )
}

export function pickPreferredMessage(
  local: Message,
  remote: Message,
  options?: { readonly authoritative?: boolean }
): Message {
  if (
    options?.authoritative ||
    (remote.steerStatus === 'pending' && local.steerStatus !== 'pending')
  )
    return local

  if (local.status === 'streaming' && remote.status === 'streaming') {
    return isStreamingMessageAhead(remote, local) ? remote : local
  }
  if (local.status !== 'streaming' && remote.status === 'streaming') {
    return local
  }
  if (local.status === 'streaming' && remote.status !== 'streaming') {
    // Preserve live streamed steps/text if daemon reconciled an orphaned turn without persisting them.
    if (
      remote.status === 'aborted' &&
      !remote.content &&
      remote.steps.length === 0 &&
      (local.content.length > 0 || local.steps.length > 0)
    ) {
      return { ...remote, content: local.content, steps: local.steps }
    }
    return remote
  }
  return sameTerminalSnapshot(local, remote) ? local : remote
}

export function upsertMessageByFreshness(
  list: readonly Message[],
  incoming: Message,
  preferIncoming: boolean
): Message[] {
  const index = list.findIndex((item) => item.id === incoming.id)
  if (index === -1) return [...list, incoming]

  const current = list[index]!
  const next = preferIncoming ? incoming : pickPreferredMessage(current, incoming)
  if (next === current) return list as Message[]
  return list.map((item, idx) => (idx === index ? next : item))
}

function replayUnmatchedEvents(message: Message, events: readonly AgentWsEvent[]): Message {
  let next = message
  for (const ev of events) {
    if (ev.messageId === next.id && next.status === 'streaming') {
      next = applyUnifiedAgentEventToMessage(next, ev.event)
    }
  }
  return next
}

export function mergeLoadedMessages(
  localList: readonly Message[] | undefined,
  remoteList: readonly Message[],
  tracker: PendingMessageLoad
): Message[] {
  const localById = new Map((localList ?? []).map((msg) => [msg.id, msg]))
  const seenIds = new Set<string>()

  const merged = remoteList.map((remote) => {
    seenIds.add(remote.id)
    const local = localById.get(remote.id)
    if (!local) {
      return tracker.unmatchedAgentEvents.length > 0 &&
        remote.status === 'streaming' &&
        remote.steps.length === 0 &&
        remote.content === ''
        ? replayUnmatchedEvents(remote, tracker.unmatchedAgentEvents)
        : remote
    }
    return pickPreferredMessage(local, remote, {
      authoritative: tracker.authoritativeIds.has(remote.id)
    })
  })

  if (!localList) return merged
  const extras = localList.filter(
    (msg) => !seenIds.has(msg.id) && tracker.authoritativeIds.has(msg.id)
  )
  if (extras.length === 0) return merged

  const combined = [...merged, ...extras]
  combined.sort((a, b) => a.createdAt - b.createdAt)
  return combined
}
