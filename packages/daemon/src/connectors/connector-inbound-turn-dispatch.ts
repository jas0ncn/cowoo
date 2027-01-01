import { createHash } from 'node:crypto'
import { nativeGroupSender } from './connector-native-group-access-store.js'

import { appendWooGuidance } from './connector-message-routing.js'
import type { NormalizedInboundMessage } from '@cowoo/connector'
import { isThreadArchived, type Agent, type MessageOrigin, type Thread } from '@cowoo/shared'
import { mergeBatchMentions, type InboundDispatchBatch } from './connector-forward-buffer.js'
import type { ConnectorIdentityCache } from './connector-identity-cache.js'
import { enrichAndDownloadInboundMessage } from './connector-inbound-enrichment.js'
import {
  buildMidThreadContextHints,
  parseConnectorSlashCommand,
  selectInboundTargetAgents
} from './connector-inbound-helpers.js'
import {
  tryHandleInboundBlockingInteraction,
  tryHandleInboundSlashCommand,
  type AskUserCursor
} from './connector-inbound-interactions.js'
import type { ConnectorInboundRouterDeps } from './connector-inbound-router.js'
import type { ConnectorBotRecord, ConnectorChannelBindingRecord } from './connector-repository.js'

export function createInboundTurnDispatcher(
  deps: ConnectorInboundRouterDeps,
  askUserCursors: Map<string, AskUserCursor>,
  identityCache: ConnectorIdentityCache,
  now: () => number,
  replyNotice: (
    bot: ConnectorBotRecord,
    msg: NormalizedInboundMessage,
    markdown: string,
    replyInThread?: boolean
  ) => Promise<void>
) {
  return async function routeToThread(
    bot: ConnectorBotRecord,
    batch: InboundDispatchBatch,
    projectId: string,
    thread: Thread,
    binding: ConnectorChannelBindingRecord | null,
    replyInThread: boolean,
    directAgent?: Agent,
    lastAddressedAgentId?: string | null,
    {
      native,
      approvedOnce = false,
      isNewTopicThread = false
    }: {
      readonly isNewTopicThread?: boolean
      readonly approvedOnce?: boolean
      readonly native?: Pick<
        MessageOrigin,
        'nativeGroupBotId' | 'senderTrustTier' | 'senderDisplayName'
      >
    } = {}
  ): Promise<void> {
    const msg = mergeBatchMentions(batch)
    const slash = parseConnectorSlashCommand(msg.text)
    if (isThreadArchived(thread) && slash?.command !== 'status') {
      await replyNotice(
        bot,
        msg,
        'This thread is archived in Cowoo. Unarchive it on Cowoo Desktop to continue.',
        replyInThread
      )
      return
    }
    const reply = replyNotice
    if (
      !native &&
      (await tryHandleInboundBlockingInteraction(
        {
          askUserCursors: askUserCursors,
          turnRunner: deps.turnRunner,
          replyNotice: reply
        },
        bot,
        msg,
        thread,
        slash,
        replyInThread
      ))
    ) {
      return
    }
    if (
      !native &&
      slash &&
      (await tryHandleInboundSlashCommand(
        { repository: deps.repository, turnRunner: deps.turnRunner, replyNotice: reply },
        slash,
        bot,
        msg,
        projectId,
        thread,
        binding,
        replyInThread
      ))
    ) {
      return
    }
    const targetResolution = selectInboundTargetAgents({
      db: deps.db,
      repository: deps.repository,
      connectorRepo: deps.connectorRepo,
      message: msg,
      projectId,
      threadId: thread.id,
      binding,
      directAgent,
      lastAddressedAgentId
    })
    if (targetResolution.blockedNotice) {
      await replyNotice(
        targetResolution.blockedNotice.bot ?? bot,
        msg,
        targetResolution.blockedNotice.message,
        replyInThread
      )
      return
    }
    const { targetAgents, promptGuidance } = targetResolution
    if (targetAgents.length === 0) return

    const contextHintByAgentId = buildMidThreadContextHints(
      deps.db,
      thread.id,
      Boolean(thread.directAgentId),
      targetAgents
    )
    const targetId = targetAgents[0]!.id
    appendWooGuidance(contextHintByAgentId, targetId, promptGuidance)

    const adapter = deps.getAdapter(bot.provider)
    const credentials = adapter ? await deps.getBotCredentials(bot) : null
    const { content, savedAttachments, skippedNotes } = await enrichAndDownloadInboundMessage({
      db: deps.db,
      paths: deps.paths,
      adapter,
      credentials,
      threadId: thread.id,
      binding,
      msg,
      isNewTopicThread,
      seedMessages: batch.seedMessages,
      mergedWithFollowup: batch.mergedWithFollowup,
      appId: bot.externalAppId,
      identityCache: identityCache,
      allowlist: deps.connectorRepo.ensureProvider(msg.provider).allowlist,
      now: now()
    })
    if (skippedNotes.length > 0) await replyNotice(bot, msg, skippedNotes.join('\n'), replyInThread)
    if (!content && savedAttachments.length === 0) return

    if (native) {
      const repo = deps.connectorRepo
      const botState = repo.getBotById(bot.id)
      const provider = repo.ensureProvider(bot.provider)
      if (
        !botState?.enabled ||
        !provider.enabled ||
        !directAgent ||
        repo.native.getSessionByThreadId(thread.id)?.trust_tier !== native.senderTrustTier ||
        deps.repository.getAgentById(directAgent.id)?.archivedAt != null
      )
        return
      if (
        native.senderTrustTier === 'collaborator' &&
        (provider.settings.nativeGroupAccessPolicy !== 'approve_per_request' ||
          (!approvedOnce && !repo.nativeAccess.hasGrant(msg, now())))
      )
        return
    }
    const collaborator =
      native?.senderTrustTier === 'collaborator' ? nativeGroupSender(msg) : undefined
    const collaboratorKey =
      collaborator &&
      createHash('sha256')
        .update(
          JSON.stringify([msg.receivingBotId, msg.chatId, collaborator.type, collaborator.id])
        )
        .digest('hex')

    deps.turnRunner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: targetId,
      targetAgentIds: targetAgents.map((a) => a.id),
      content,
      ...(savedAttachments.length > 0 ? { attachments: savedAttachments } : {}),
      origin: {
        provider: msg.provider,
        externalMessageId: msg.messageId,
        externalChatId: msg.chatId,
        ...(native ?? { senderTrustTier: 'owner' as const }),
        ...(collaboratorKey && { collaboratorKey })
      },
      ...(contextHintByAgentId.size > 0
        ? { connectorContextHintByAgentId: contextHintByAgentId }
        : {})
    })
    if (binding?.scope === 'project') {
      deps.connectorRepo.updateThreadLinkLastAgent(msg.provider, thread.id, targetId)
    }
  }
}
