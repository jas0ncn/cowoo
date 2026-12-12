import { buildFeishuInteractiveCard } from '@cowoo/connector'
import type { DaemonWsEvent } from '@cowoo/shared'
import {
  resolveOutboundDestination,
  type OutboundDispatchDeps
} from './connector-outbound-dispatch.js'

export async function dispatchHandoffNotification(
  deps: OutboundDispatchDeps,
  handoff: Extract<DaemonWsEvent, { kind: 'handoff_updated' }>['handoff']
): Promise<void> {
  if (deps.connectorRepo.native.getSessionByThreadId(handoff.threadId)) return
  if (handoff.status !== 'queued' && handoff.status !== 'pending_confirm') return
  const destination = resolveOutboundDestination(deps, handoff.threadId)
  if (!destination) return
  const adapter = deps.getAdapter(destination.provider)
  const bot = deps.connectorRepo.getBotById(destination.creatingBotId)
  if (!adapter || !bot) return
  const creds = await deps.getBotCredentials(bot)
  if (!creds) return

  const fromName = deps.repository.getAgentById(handoff.fromAgentId)?.name ?? 'Agent'
  const toName = deps.repository.getAgentById(handoff.toAgentId)?.name ?? 'Agent'
  const markdown =
    handoff.status === 'pending_confirm'
      ? `⏸️ **Handoff Guard**: @${fromName} → @${toName}: ${handoff.title}\n\nReply \`/allow\` to continue or \`/deny\` to cancel.`
      : `🔄 **@${fromName} → @${toName}**: ${handoff.title}`

  try {
    const sent = await adapter.sendCard(creds, {
      receiveIdType: destination.receiveIdType,
      receiveId: destination.receiveId,
      cardJson: buildFeishuInteractiveCard({ markdown }),
      replyToMessageId: destination.replyToMessageId,
      replyInThread: destination.replyInThread
    })
    deps.connectorRepo.recordOutboundMessage({
      provider: destination.provider,
      externalMessageId: sent.externalMessageId,
      cowooMessageId: null,
      threadId: handoff.threadId,
      botId: bot.id
    })
  } catch {
    // Best-effort handoff notification.
  }
}
