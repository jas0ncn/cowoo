import { CHIEF_THREAD_ID } from '@cowoo/shared'
import {
  formatSharedChat,
  type BotCredentials,
  type ConnectorProviderAdapter,
  type NormalizedInboundAttachment,
  type NormalizedInboundMessage
} from '@cowoo/connector'
import type { ConnectorAllowlistEntry, MessageAttachment } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { ConnectorIdentityCache } from './connector-identity-cache.js'
import { downloadInboundAttachments } from './connector-inbound-attachments.js'
import type { ConnectorChannelBindingRecord } from './connector-repository.js'

const MAX_QUOTED_CHARS = 1_600
const LEGACY_MERGE_FORWARD_PLACEHOLDER = 'Merged and Forwarded Message'

export function buildKnownNamesById(
  allowlist: readonly ConnectorAllowlistEntry[],
  msg: Pick<NormalizedInboundMessage, 'senderOpenId' | 'senderUnionId'>
): Map<string, string> {
  const names = new Map<string, string>()
  for (const entry of allowlist) {
    const displayName = entry.displayName?.trim()
    if (!displayName) continue
    names.set(entry.id, displayName)
    if (
      msg.senderOpenId &&
      ((entry.idType === 'union_id' && entry.id === msg.senderUnionId) ||
        (entry.idType === 'open_id' && entry.id === msg.senderOpenId))
    ) {
      names.set(msg.senderOpenId, displayName)
    }
  }
  return names
}

interface LocalParentMessage {
  readonly content: string
  readonly senderType: string
}

function lookupLocalParentMessage(
  db: DatabaseSync,
  provider: string,
  threadId: string,
  parentExternalMessageId: string
): LocalParentMessage | null {
  const inboundRow = db
    .prepare(
      `SELECT content, sender_type
         FROM messages
        WHERE thread_id = ?
          AND origin_json IS NOT NULL
          AND json_extract(origin_json, '$.externalMessageId') = ?
        ORDER BY created_at DESC
        LIMIT 1`
    )
    .get(threadId, parentExternalMessageId) as { content: string; sender_type: string } | undefined
  if (inboundRow) {
    return { content: inboundRow.content, senderType: inboundRow.sender_type }
  }

  const outboundRow = db
    .prepare(
      `SELECT m.content, m.sender_type
         FROM connector_outbound_messages o
         JOIN messages m ON m.id = o.cowoo_message_id
        WHERE o.provider = ? AND o.external_message_id = ?
          AND m.thread_id != ?
        LIMIT 1`
    )
    .get(provider, parentExternalMessageId, CHIEF_THREAD_ID) as
    | { content: string; sender_type: string }
    | undefined
  if (outboundRow) {
    return { content: outboundRow.content, senderType: outboundRow.sender_type }
  }
  return null
}

function isUsableLocalContent(content: string): boolean {
  const trimmed = content.trim()
  return (
    trimmed.length > 0 &&
    trimmed !== LEGACY_MERGE_FORWARD_PLACEHOLDER &&
    trimmed !== '[Shared chat]'
  )
}

function formatQuotedBlock(quotedText: string, senderLabel?: string): string {
  const trimmed = quotedText.trim()
  const clipped =
    trimmed.length > MAX_QUOTED_CHARS ? `${trimmed.slice(0, MAX_QUOTED_CHARS).trimEnd()}…` : trimmed
  const header = senderLabel ? `> [Replying to ${senderLabel}]` : '> [Replying to message]'
  const bodyLines = clipped.split('\n').map((line) => (line ? `> ${line}` : '>'))
  return [header, ...bodyLines].join('\n')
}

function shouldResolveQuotedParent(
  msg: NormalizedInboundMessage,
  binding: ConnectorChannelBindingRecord | null,
  mergedSeedIds: ReadonlySet<string>
): boolean {
  if (!msg.parentId || msg.parentId === msg.messageId) return false
  if (mergedSeedIds.has(msg.parentId)) return false
  if (binding?.scope === 'project' && msg.rootId && msg.parentId === msg.rootId) {
    return false
  }
  return true
}

function pushUniqueAttachments(
  target: NormalizedInboundAttachment[],
  seenKeys: Set<string>,
  items: readonly NormalizedInboundAttachment[]
): void {
  for (const item of items) {
    const key = `${item.kind}:${item.fileKey}`
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    target.push(item)
  }
}

function markUnavailableImages(content: string, failedImageIndices: ReadonlySet<number>): string {
  if (!content || failedImageIndices.size === 0) return content
  let idx = 0
  return content.replace(/\[Image\]/g, (match) => {
    const failed = failedImageIndices.has(idx)
    idx += 1
    return failed ? '[Image (unavailable)]' : match
  })
}

export interface EnrichedInboundContent {
  readonly content: string
  readonly attachments: NormalizedInboundAttachment[]
}

interface ResolveContentCallbacks {
  readonly knownNamesById?: ReadonlyMap<string, string>
  readonly isContactApiSkipped?: (openId: string) => boolean
  readonly onContactApiError?: (openId: string, code: number | undefined) => void
  readonly onIdentityLearned?: (openId: string, name: string) => void
}

function buildResolveOptions(input: {
  readonly appId?: string
  readonly identityCache?: ConnectorIdentityCache
  readonly knownNamesById?: ReadonlyMap<string, string>
  readonly now: number
}): ResolveContentCallbacks | undefined {
  const { appId, identityCache, knownNamesById, now } = input
  if (identityCache && appId) {
    const names = identityCache.getKnownNames(appId)
    if (knownNamesById) {
      for (const [id, name] of knownNamesById) {
        if (!names.has(id)) names.set(id, name)
      }
    }
    return {
      ...(names.size > 0 ? { knownNamesById: names } : {}),
      isContactApiSkipped: (openId) => identityCache.isContactApiSkipped(appId, openId, now),
      onContactApiError: (openId, code) =>
        identityCache.recordContactApiError(appId, openId, code, now),
      onIdentityLearned: (openId, name) => identityCache.learn(appId, openId, name)
    }
  }
  return knownNamesById && knownNamesById.size > 0 ? { knownNamesById } : undefined
}

async function resolveMergeForwardSeed(
  adapter: ConnectorProviderAdapter | null,
  credentials: BotCredentials | null,
  messageId: string,
  resolveOpts: ResolveContentCallbacks | undefined
): Promise<{
  readonly text: string
  readonly attachments: readonly NormalizedInboundAttachment[]
}> {
  if (adapter?.resolveMessageContent && credentials) {
    try {
      const resolved = await adapter.resolveMessageContent(credentials, messageId, resolveOpts)
      if (resolved) {
        return { text: resolved.text.trim(), attachments: resolved.attachments }
      }
    } catch {
      // Fall through to graceful degradation below.
    }
  }
  return { text: '[Merged and Forwarded Message]', attachments: [] }
}

export async function enrichInboundMessageContent(input: {
  readonly db: DatabaseSync
  readonly adapter: ConnectorProviderAdapter | null
  readonly credentials: BotCredentials | null
  readonly threadId: string
  readonly binding: ConnectorChannelBindingRecord | null
  readonly msg: NormalizedInboundMessage
  readonly seedMessages?: readonly NormalizedInboundMessage[]
  readonly mergedWithFollowup?: boolean
  readonly appId?: string
  readonly identityCache?: ConnectorIdentityCache
  readonly knownNamesById?: ReadonlyMap<string, string>
  readonly now?: number
}): Promise<EnrichedInboundContent> {
  const { db, adapter, credentials, threadId, binding, msg } = input
  const now = input.now ?? Date.now()
  const seedMessages = input.seedMessages ?? []
  const mergedWithFollowup = input.mergedWithFollowup ?? false
  const resolveOpts = buildResolveOptions({
    appId: input.appId,
    identityCache: input.identityCache,
    knownNamesById: input.knownNamesById,
    now
  })

  const attachments: NormalizedInboundAttachment[] = []
  const seenAttachmentKeys = new Set<string>()
  const seedTextBlocks: string[] = []
  const mergedSeedIds = new Set<string>()

  async function resolveText(
    message: Pick<NormalizedInboundMessage, 'text' | 'sharedChatId'>
  ): Promise<string> {
    const { sharedChatId } = message
    if (!sharedChatId) return message.text.trim()
    if (adapter?.getChatInfo && credentials) {
      try {
        const info = await adapter.getChatInfo(credentials, sharedChatId)
        return formatSharedChat(sharedChatId, info.name)
      } catch {
        // The receiving bot may not belong to the shared group.
      }
    }
    return formatSharedChat(sharedChatId)
  }

  // Expand buffered seeds (for merged follow-ups, all seeds precede msg; for multi-media flush, extra seeds follow msg[0]).
  const precedingSeeds = mergedWithFollowup ? seedMessages : []
  const extraStandaloneSeeds = !mergedWithFollowup ? seedMessages.slice(1) : []

  for (const seed of precedingSeeds) {
    mergedSeedIds.add(seed.messageId)
    pushUniqueAttachments(attachments, seenAttachmentKeys, seed.attachments)
    if (seed.messageType === 'merge_forward') {
      const expanded = await resolveMergeForwardSeed(
        adapter,
        credentials,
        seed.messageId,
        resolveOpts
      )
      if (expanded.text) seedTextBlocks.push(expanded.text)
      pushUniqueAttachments(attachments, seenAttachmentKeys, expanded.attachments)
    } else {
      const text = await resolveText(seed)
      if (text) seedTextBlocks.push(text)
    }
  }

  pushUniqueAttachments(attachments, seenAttachmentKeys, msg.attachments)
  for (const extraSeed of extraStandaloneSeeds) {
    pushUniqueAttachments(attachments, seenAttachmentKeys, extraSeed.attachments)
  }

  let bodyText = await resolveText(msg)
  if (msg.messageType === 'merge_forward') {
    const expanded = await resolveMergeForwardSeed(adapter, credentials, msg.messageId, resolveOpts)
    bodyText = expanded.text || bodyText || '[Merged and Forwarded Message]'
    pushUniqueAttachments(attachments, seenAttachmentKeys, expanded.attachments)
  }

  let quotedBlock = ''
  if (shouldResolveQuotedParent(msg, binding, mergedSeedIds) && msg.parentId) {
    const local = lookupLocalParentMessage(db, msg.provider, threadId, msg.parentId)
    if (local && isUsableLocalContent(local.content)) {
      quotedBlock = formatQuotedBlock(
        local.content,
        local.senderType === 'agent' ? 'Agent' : undefined
      )
    } else if (adapter?.resolveMessageContent && credentials) {
      try {
        const resolvedParent = await adapter.resolveMessageContent(
          credentials,
          msg.parentId,
          resolveOpts
        )
        if (resolvedParent) {
          const parentText = await resolveText(resolvedParent)
          if (parentText) {
            const quoteSender =
              !resolvedParent.senderIsFallback && resolvedParent.senderLabel
                ? resolvedParent.senderLabel
                : resolvedParent.senderOpenId && resolvedParent.senderOpenId === msg.senderOpenId
                  ? 'your earlier message'
                  : undefined
            quotedBlock = formatQuotedBlock(parentText, quoteSender)
          }
          pushUniqueAttachments(attachments, seenAttachmentKeys, resolvedParent.attachments)
        }
      } catch {
        // Ignore remote parent fetch failure and still deliver the user's reply.
      }
    }
  }

  const primaryBlock = quotedBlock
    ? bodyText
      ? `${quotedBlock}\n\n${bodyText}`
      : quotedBlock
    : bodyText
  const content = [...seedTextBlocks, primaryBlock].filter(Boolean).join('\n\n')
  return { content, attachments }
}

export async function enrichAndDownloadInboundMessage(input: {
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly adapter: ConnectorProviderAdapter | null
  readonly credentials: BotCredentials | null
  readonly threadId: string
  readonly binding: ConnectorChannelBindingRecord | null
  readonly msg: NormalizedInboundMessage
  readonly seedMessages?: readonly NormalizedInboundMessage[]
  readonly mergedWithFollowup?: boolean
  readonly appId?: string
  readonly identityCache?: ConnectorIdentityCache
  readonly allowlist?: readonly ConnectorAllowlistEntry[]
  readonly knownNamesById?: ReadonlyMap<string, string>
  readonly now?: number
}): Promise<{
  readonly content: string
  readonly savedAttachments: MessageAttachment[]
  readonly skippedNotes: string[]
}> {
  if (input.identityCache && input.appId) {
    for (const seed of input.seedMessages ?? []) {
      input.identityCache.learnFromInboundMessage(input.appId, seed, input.allowlist ?? [])
    }
    input.identityCache.learnFromInboundMessage(input.appId, input.msg, input.allowlist ?? [])
  }
  const knownNamesById =
    input.knownNamesById ??
    (!input.identityCache && input.allowlist
      ? buildKnownNamesById(input.allowlist, input.msg)
      : undefined)
  const enriched = await enrichInboundMessageContent({ ...input, knownNamesById })
  if (enriched.attachments.length === 0 || !input.adapter || !input.credentials) {
    return { content: enriched.content.trim(), savedAttachments: [], skippedNotes: [] }
  }
  const downloaded = await downloadInboundAttachments({
    adapter: input.adapter,
    credentials: input.credentials,
    paths: input.paths,
    threadId: input.threadId,
    messageId: input.msg.messageId,
    attachments: enriched.attachments
  })
  const baseContent = markUnavailableImages(enriched.content.trim(), downloaded.failedImageIndices)
  const content =
    downloaded.inlineNotes.length > 0
      ? [baseContent, ...downloaded.inlineNotes].filter(Boolean).join('\n\n')
      : baseContent
  return {
    content,
    savedAttachments: downloaded.saved,
    skippedNotes: downloaded.skippedNotes
  }
}
