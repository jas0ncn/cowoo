import type { NormalizedInboundMention, NormalizedInboundMessage } from '@cowoo/connector'
import { MAX_ATTACHMENTS_PER_MESSAGE } from '@cowoo/shared'

export const DEFAULT_MERGE_FORWARD_GRACE_MS = 2_000
export const DEFAULT_MEDIA_SEED_GRACE_MS = 1_200
export const MAX_MERGED_MEDIA_SEEDS = 5

const MEDIA_SEED_TYPES = new Set(['image', 'file', 'media'])

export interface InboundDispatchBatch {
  readonly primaryMessage: NormalizedInboundMessage
  readonly seedMessages: readonly NormalizedInboundMessage[]
  readonly mergedWithFollowup: boolean
}

export function mergeBatchMentions(batch: InboundDispatchBatch): NormalizedInboundMessage {
  if (batch.seedMessages.length === 0) return batch.primaryMessage
  const merged: NormalizedInboundMention[] = []
  const seen = new Set<string>()
  for (const m of [...batch.seedMessages, batch.primaryMessage]) {
    for (const mention of m.mentions) {
      const id = mention.openId || mention.key
      if (!seen.has(id)) {
        seen.add(id)
        merged.push(mention)
      }
    }
  }
  return merged.length === batch.primaryMessage.mentions.length
    ? batch.primaryMessage
    : { ...batch.primaryMessage, mentions: merged }
}

export interface ConnectorForwardBufferOptions {
  readonly mergeForwardWaitMs?: number
  readonly mediaSeedWaitMs?: number
  readonly onFlush: (anchorKey: string, batch: InboundDispatchBatch) => void
}

interface BufferedSeedEntry {
  readonly anchorKey: string
  readonly chatScopeKey: string
  readonly senderKey: string
  readonly seedMessages: NormalizedInboundMessage[]
  readonly seedMessageIds: Set<string>
  readonly isMedia: boolean
  attachmentCount: number
  timer: ReturnType<typeof setTimeout>
}

export function computeInboundAnchorKey(
  msg: Pick<NormalizedInboundMessage, 'provider' | 'chatId' | 'threadId'>
): string {
  return msg.threadId
    ? `${msg.provider}:${msg.chatId}:${msg.threadId}`
    : `${msg.provider}:${msg.chatId}`
}

function computeChatScopeKey(msg: Pick<NormalizedInboundMessage, 'provider' | 'chatId'>): string {
  return `${msg.provider}:${msg.chatId}`
}

function computeSenderKey(
  msg: Pick<NormalizedInboundMessage, 'senderUnionId' | 'senderOpenId'>
): string {
  return msg.senderUnionId || msg.senderOpenId || 'unknown'
}

function toStandaloneBatch(entry: BufferedSeedEntry): InboundDispatchBatch {
  return {
    primaryMessage: entry.seedMessages[0]!,
    seedMessages: [...entry.seedMessages],
    mergedWithFollowup: false
  }
}

/**
 * Buffers media, forwarded messages and shared group cards briefly so an immediate follow-up
 * question merges into a single Cowoo user message and single Agent turn while preserving
 * strict FIFO ordering for unrelated messages.
 */
export class ConnectorForwardBuffer {
  private readonly entries: BufferedSeedEntry[] = []
  private readonly mergeForwardWaitMs: number
  private readonly mediaSeedWaitMs: number
  private disposed = false

  constructor(private readonly options: ConnectorForwardBufferOptions) {
    this.mergeForwardWaitMs = options.mergeForwardWaitMs ?? DEFAULT_MERGE_FORWARD_GRACE_MS
    this.mediaSeedWaitMs = options.mediaSeedWaitMs ?? DEFAULT_MEDIA_SEED_GRACE_MS
  }

  get pendingCount(): number {
    return this.entries.length
  }

  private classifySeedWaitMs(msg: NormalizedInboundMessage, isSlashCommand: boolean): number {
    if (isSlashCommand) return 0
    // A shared card's text is generated metadata, not a user instruction.
    if (msg.messageType === 'share_chat') return Math.max(0, this.mergeForwardWaitMs)
    if (msg.text.trim().length > 0) return 0
    if (msg.messageType === 'merge_forward') return Math.max(0, this.mergeForwardWaitMs)
    if (msg.messageType && MEDIA_SEED_TYPES.has(msg.messageType) && msg.attachments.length > 0) {
      return Math.max(0, this.mediaSeedWaitMs)
    }
    return 0
  }

  private removeEntryAt(index: number): BufferedSeedEntry {
    const [entry] = this.entries.splice(index, 1)
    clearTimeout(entry!.timer)
    return entry!
  }

  private drainAnchorEntriesBefore(
    anchorKey: string,
    maxIndexExclusive: number
  ): InboundDispatchBatch[] {
    const drained: InboundDispatchBatch[] = []
    let i = 0
    let limit = maxIndexExclusive
    while (i < limit && i < this.entries.length) {
      if (this.entries[i]!.anchorKey === anchorKey) {
        drained.push(toStandaloneBatch(this.removeEntryAt(i)))
        limit -= 1
      } else {
        i += 1
      }
    }
    return drained
  }

  private drainAllForAnchor(anchorKey: string): InboundDispatchBatch[] {
    return this.drainAnchorEntriesBefore(anchorKey, this.entries.length)
  }

  private scheduleTimer(entry: BufferedSeedEntry, waitMs: number): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      if (this.disposed) return
      const idx = this.entries.indexOf(entry)
      if (idx === -1) return
      this.entries.splice(idx, 1)
      this.options.onFlush(entry.anchorKey, toStandaloneBatch(entry))
    }, waitMs)
    timer.unref?.()
    return timer
  }

  ingest(
    msg: NormalizedInboundMessage,
    opts?: {
      readonly isSlashCommand?: boolean
      readonly isTopicGroup?: boolean
      readonly nativeGroupKey?: string
    }
  ): readonly InboundDispatchBatch[] {
    const isSlashCommand = opts?.isSlashCommand ?? false
    const anchorKey = opts?.nativeGroupKey ?? computeInboundAnchorKey(msg)
    const chatScopeKey = opts?.nativeGroupKey ?? computeChatScopeKey(msg)
    const senderKey = computeSenderKey(msg)
    const waitMs = this.classifySeedWaitMs(msg, isSlashCommand)

    if (waitMs > 0) {
      const isMedia = MEDIA_SEED_TYPES.has(msg.messageType ?? '')
      const lastAnchorIdx = this.findLastAnchorIndex(anchorKey)
      if (lastAnchorIdx !== -1) {
        const existing = this.entries[lastAnchorIdx]!
        const canAppendMedia =
          isMedia &&
          existing.isMedia &&
          existing.senderKey === senderKey &&
          existing.seedMessages.length < MAX_MERGED_MEDIA_SEEDS &&
          existing.attachmentCount + msg.attachments.length <= MAX_ATTACHMENTS_PER_MESSAGE
        if (canAppendMedia) {
          existing.seedMessages.push(msg)
          existing.seedMessageIds.add(msg.messageId)
          existing.attachmentCount += msg.attachments.length
          clearTimeout(existing.timer)
          existing.timer = this.scheduleTimer(existing, waitMs)
          return []
        }
      }

      const drained = this.drainAllForAnchor(anchorKey)
      const entry: BufferedSeedEntry = {
        anchorKey,
        chatScopeKey,
        senderKey,
        seedMessages: [msg],
        seedMessageIds: new Set([msg.messageId]),
        isMedia,
        attachmentCount: msg.attachments.length,
        timer: undefined as unknown as ReturnType<typeof setTimeout>
      }
      entry.timer = this.scheduleTimer(entry, waitMs)
      this.entries.push(entry)
      return drained
    }

    if (isSlashCommand) {
      return [
        ...this.drainAllForAnchor(anchorKey),
        { primaryMessage: msg, seedMessages: [], mergedWithFollowup: false }
      ]
    }

    // 1. Explicit reply matching a buffered seed by parentId or rootId (same chat + sender).
    const linkedIdx = this.entries.findIndex(
      (entry) =>
        entry.chatScopeKey === chatScopeKey &&
        entry.senderKey === senderKey &&
        ((msg.parentId !== undefined && entry.seedMessageIds.has(msg.parentId)) ||
          (msg.rootId !== undefined && entry.seedMessageIds.has(msg.rootId)))
    )
    if (linkedIdx !== -1) {
      const matched = this.entries[linkedIdx]!
      const olderDrained = this.drainAnchorEntriesBefore(anchorKey, linkedIdx)
      const currentIdx = this.entries.indexOf(matched)
      const taken = currentIdx !== -1 ? this.removeEntryAt(currentIdx) : matched
      return [
        ...olderDrained,
        { primaryMessage: msg, seedMessages: [...taken.seedMessages], mergedWithFollowup: true }
      ]
    }

    // 2. Explicit reply to a different earlier message -> FIFO-drain pending seeds, do not merge.
    const isTopicRootNoise = Boolean(
      opts?.isTopicGroup && msg.rootId && msg.parentId === msg.rootId
    )
    const repliesToDifferentMessage = Boolean(
      msg.parentId && msg.parentId !== msg.messageId && !isTopicRootNoise
    )
    if (repliesToDifferentMessage) {
      return [
        ...this.drainAllForAnchor(anchorKey),
        { primaryMessage: msg, seedMessages: [], mergedWithFollowup: false }
      ]
    }

    // 3. Same anchor + same sender plain follow-up text -> merge with the latest pending seed.
    const sameAnchorSenderIdx = this.findLastAnchorSenderIndex(anchorKey, senderKey)
    if (sameAnchorSenderIdx !== -1) {
      const matched = this.entries[sameAnchorSenderIdx]!
      const olderDrained = this.drainAnchorEntriesBefore(anchorKey, sameAnchorSenderIdx)
      const currentIdx = this.entries.indexOf(matched)
      const taken = currentIdx !== -1 ? this.removeEntryAt(currentIdx) : matched
      return [
        ...olderDrained,
        { primaryMessage: msg, seedMessages: [...taken.seedMessages], mergedWithFollowup: true }
      ]
    }

    // 4. Different sender or no matching seed -> FIFO-drain older seeds first so nothing overtakes.
    return [
      ...this.drainAllForAnchor(anchorKey),
      { primaryMessage: msg, seedMessages: [], mergedWithFollowup: false }
    ]
  }

  private findLastAnchorIndex(anchorKey: string): number {
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      if (this.entries[i]!.anchorKey === anchorKey) return i
    }
    return -1
  }

  private findLastAnchorSenderIndex(anchorKey: string, senderKey: string): number {
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      const entry = this.entries[i]!
      if (entry.anchorKey === anchorKey && entry.senderKey === senderKey) return i
    }
    return -1
  }

  dispose(): void {
    this.disposed = true
    for (const entry of this.entries.splice(0)) {
      clearTimeout(entry.timer)
    }
  }
}
