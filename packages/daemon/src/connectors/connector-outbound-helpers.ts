import { fitFeishuCardContent, isCardWithinPatchAge, type BotCredentials } from '@cowoo/connector'
import type { DatabaseSync } from 'node:sqlite'
import { displayStructuredAgentMentions, type Message, type UnifiedAgentEvent } from '@cowoo/shared'
import {
  addMessageReactionWithFallback,
  removeMessageReactionBestEffort,
  sendCardWithSpeakerFallback,
  type OutboundDispatchDeps,
  type OutboundSpeakerFallback,
  type ResolvedOutboundDestination
} from './connector-outbound-dispatch.js'
import type { ConnectorProviderId } from '@cowoo/shared'
import type { ConnectorBotRecord } from './connector-repository.js'

export function summarizeAgentStage(
  event: UnifiedAgentEvent,
  editedFilesCount: number
): { readonly label: string; readonly editedFilesCount: number } | null {
  switch (event.type) {
    case 'thinking_delta':
      return { label: 'Thinking…', editedFilesCount }
    case 'message_delta':
      return { label: 'Writing response…', editedFilesCount }
    case 'tool_start': {
      const lower = event.name.toLowerCase()
      if (/edit|write|patch|create_file/.test(lower)) {
        const nextCount = editedFilesCount + 1
        return {
          label: `Editing ${nextCount} ${nextCount === 1 ? 'file' : 'files'}…`,
          editedFilesCount: nextCount
        }
      }
      if (/read|grep|glob|find|search|ls|list/.test(lower)) {
        return { label: 'Reading files…', editedFilesCount }
      }
      if (/bash|shell|exec|command|terminal|run/.test(lower)) {
        return { label: 'Running command…', editedFilesCount }
      }
      return { label: `Running ${event.name}…`, editedFilesCount }
    }
    default:
      return null
  }
}

export function listModifiedFilesForMessage(db: DatabaseSync, messageId: string): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT file_path FROM git_change_attributions
       WHERE message_id = ? ORDER BY file_path ASC LIMIT 20`
    )
    .all(messageId) as Array<{ file_path: string }>
  return rows.map((row) => row.file_path)
}

export function formatFinalCardMarkdown(
  content: string,
  status: 'done' | 'aborted' | 'error',
  modifiedFiles: readonly string[]
): string {
  const parts: string[] = []
  const body = displayStructuredAgentMentions(content).trim()
  if (body) {
    parts.push(body)
  } else if (status === 'aborted') {
    parts.push('_Stopped._')
  } else if (status === 'error') {
    parts.push('_Turn failed with an error._')
  }

  if (modifiedFiles.length > 0) {
    const fileLines = modifiedFiles.slice(0, 10).map((f) => `- \`${f}\``)
    if (modifiedFiles.length > 10) {
      fileLines.push(`- _+${modifiedFiles.length - 10} more files_`)
    }
    parts.push(`**Modified files (${modifiedFiles.length})**\n${fileLines.join('\n')}`)
  }

  return parts.join('\n\n') || '_Done._'
}

export function slugifyAttachmentName(title: string, messageId: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
  return `${slug || 'response'}-${messageId.slice(0, 8)}.md`
}

export async function deliverFinalFeishuCard(
  deps: OutboundDispatchDeps & { readonly db: DatabaseSync },
  target: {
    readonly threadId: string
    readonly bot: ConnectorBotRecord
    readonly credentials: BotCredentials
    readonly destination: ResolvedOutboundDestination
    readonly desktopQuote?: string
    readonly speakerFallbackName?: string
    readonly fallback?: OutboundSpeakerFallback
    readonly createdAt: number
    readonly externalMessageId: string | null
  },
  message: Message
): Promise<boolean> {
  const adapter = deps.getAdapter(target.destination.provider)
  if (!adapter) return false

  const modifiedFiles = target.destination.nativeGroup
    ? []
    : listModifiedFilesForMessage(deps.db, message.id)
  const finalStatus = message.status === 'streaming' ? 'done' : message.status
  const nativeContent =
    finalStatus === 'error' ? '' : message.content.replace(/<at(?:\s[^>]*)?>|<\/at\s*>/gi, '')
  const content = target.destination.nativeGroup ? nativeContent : message.content
  const markdown = formatFinalCardMarkdown(content, finalStatus, modifiedFiles)
  let activeBot = target.bot
  let activeCreds = target.credentials
  let fitted = fitFeishuCardContent({
    markdown,
    desktopQuote: target.desktopQuote,
    speakerFallbackName: target.speakerFallbackName
  })

  try {
    if (target.externalMessageId && isCardWithinPatchAge(target.createdAt, deps.now())) {
      await adapter.patchCard(activeCreds, target.externalMessageId, fitted.cardJson)
    } else {
      const sent = await sendCardWithSpeakerFallback(deps, {
        threadId: target.threadId,
        cowooMessageId: message.id,
        destination: target.destination,
        bot: activeBot,
        credentials: activeCreds,
        fallback: target.fallback,
        speakerFallbackName: target.speakerFallbackName,
        buildCard: (name) => {
          fitted = fitFeishuCardContent({
            markdown,
            desktopQuote: target.desktopQuote,
            speakerFallbackName: name
          })
          return fitted.cardJson
        }
      })
      if (!sent) return false
      activeBot = sent.bot
      activeCreds = sent.credentials
    }

    if (fitted.truncated && fitted.overflowMarkdown) {
      const thread = deps.repository.getThreadById(target.threadId)
      const fileName = slugifyAttachmentName(thread?.title ?? 'response', message.id)
      const uploaded = await adapter.uploadFile(activeCreds, {
        fileName,
        bytes: Buffer.from(fitted.overflowMarkdown, 'utf8')
      })
      const sentFile = await adapter.sendFileMessage(activeCreds, {
        receiveIdType: target.destination.receiveIdType,
        receiveId: target.destination.receiveId,
        fileKey: uploaded.fileKey,
        replyToMessageId: target.destination.replyToMessageId,
        replyInThread: target.destination.replyInThread
      })
      deps.connectorRepo.recordOutboundMessage({
        provider: target.destination.provider,
        externalMessageId: sentFile.externalMessageId,
        cowooMessageId: message.id,
        threadId: target.threadId,
        botId: activeBot.id
      })
    }
    return true
  } catch {
    // Never crash daemon broadcast loop on remote delivery failure.
    return false
  }
}

export interface ResolvedTurnSpeaker {
  readonly destination: ResolvedOutboundDestination
  readonly bot: ConnectorBotRecord
  readonly credentials: BotCredentials
  readonly speakerFallbackName?: string
  readonly fallback?: OutboundSpeakerFallback
}

interface ActiveReactionGroup {
  readonly provider: ConnectorProviderId
  readonly externalMessageId: string
  readonly activeTurnIds: Set<string>
  anyDeliveredReply: boolean
  anyErrorOrAbort: boolean
  loadingPromise: Promise<{
    readonly credentials: BotCredentials
    readonly reactionId: string | null
  } | null> | null
  lastSpeaker: ResolvedTurnSpeaker | null
}

export class OutboundReactionTracker {
  private readonly groups = new Map<string, ActiveReactionGroup>()

  clear(): void {
    this.groups.clear()
  }

  attachLoading(
    deps: OutboundDispatchDeps,
    turnMessageId: string,
    externalMessageId: string,
    resolved: ResolvedTurnSpeaker
  ): void {
    let group = this.groups.get(externalMessageId)
    if (!group) {
      group = {
        provider: resolved.destination.provider,
        externalMessageId,
        activeTurnIds: new Set(),
        anyDeliveredReply: false,
        anyErrorOrAbort: false,
        loadingPromise: null,
        lastSpeaker: resolved
      }
      this.groups.set(externalMessageId, group)
    }
    group.activeTurnIds.add(turnMessageId)
    group.lastSpeaker = resolved
    if (!group.loadingPromise) {
      group.loadingPromise = addMessageReactionWithFallback(deps, {
        destination: resolved.destination,
        bot: resolved.bot,
        credentials: resolved.credentials,
        fallback: resolved.fallback,
        externalMessageId,
        state: 'loading'
      })
    }
  }

  async finishTurn(
    deps: OutboundDispatchDeps,
    input: {
      readonly turnMessageId: string
      readonly externalMessageId: string
      readonly deliveredReply: boolean
      readonly status: 'done' | 'aborted' | 'error'
    }
  ): Promise<void> {
    const group = this.groups.get(input.externalMessageId)
    if (!group) return
    group.activeTurnIds.delete(input.turnMessageId)
    if (input.status === 'done' && input.deliveredReply) group.anyDeliveredReply = true
    if (input.status === 'error' || input.status === 'aborted') group.anyErrorOrAbort = true
    if (group.activeTurnIds.size > 0) return

    this.groups.delete(input.externalMessageId)
    const loading = group.loadingPromise ? await group.loadingPromise : null
    if (loading?.reactionId) {
      await removeMessageReactionBestEffort(
        deps,
        group.provider,
        loading.credentials,
        input.externalMessageId,
        loading.reactionId
      )
    }
    if (!group.anyErrorOrAbort && group.anyDeliveredReply && group.lastSpeaker) {
      await addMessageReactionWithFallback(deps, {
        destination: group.lastSpeaker.destination,
        bot: group.lastSpeaker.bot,
        credentials: group.lastSpeaker.credentials,
        fallback: group.lastSpeaker.fallback,
        externalMessageId: input.externalMessageId,
        state: 'done'
      })
    }
  }
}
