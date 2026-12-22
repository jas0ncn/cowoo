import type { WeixinMessage } from '@cowoo/connector'
import { isThreadArchived, type Agent, type DaemonWsEvent, type Thread } from '@cowoo/shared'
import type { ThreadTurnRunner } from '../../coordinator/turns/thread-turn-runner.js'
import type { ProjectRepository } from '../../db/project-repository.js'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import { ensureAskUserCursor, type AskUserCursor } from '../connector-inbound-interactions.js'
import { tryHandleWeixinBlockingInteraction } from './weixin-inbound-interactions.js'
import {
  downloadWeixinInboundAttachments,
  parseWeixinInboundItems
} from './weixin-inbound-media.js'
import type { WeixinOutboundService } from './weixin-outbound-service.js'
import type { WeixinAccountRecord, WeixinRepository } from './weixin-repository.js'
import { formatNoProjectGuidance, handleWeixinSlashOrMention } from './weixin-slash-commands.js'

export interface WeixinInboundHandlerDeps {
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly weixinRepo: WeixinRepository
  readonly turnRunner: Pick<
    ThreadTurnRunner,
    | 'sendUserMessage'
    | 'abortThread'
    | 'hasActiveTurnsInThread'
    | 'listThreadInteractions'
    | 'listThreadHandoffs'
    | 'respondToInteraction'
    | 'approveHandoff'
    | 'cancelHandoff'
  >
  readonly outbound: WeixinOutboundService
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly broadcastOverview: () => void
  readonly fetchImpl?: typeof fetch
  readonly now?: () => number
}

export class WeixinInboundHandler {
  private readonly askUserCursors = new Map<string, AskUserCursor>()

  constructor(private readonly deps: WeixinInboundHandlerDeps) {}

  ensureAskUserCursor(requestId: string): AskUserCursor {
    return ensureAskUserCursor(this.askUserCursors, requestId)
  }

  clearAskUserCursor(requestId: string): void {
    this.askUserCursors.delete(requestId)
  }

  dispose(): void {
    this.askUserCursors.clear()
  }

  async handleMessage(msg: WeixinMessage): Promise<void> {
    const now = this.deps.now ? this.deps.now() : Date.now()
    const account = this.deps.weixinRepo.getAccount()
    if (!account || !account.enabled) return
    if (
      account.status === 'paused_reauth' ||
      (account.pausedUntil !== null && account.pausedUntil > now)
    ) {
      return
    }

    // Fail-Closed Owner check: silently ignore non-owner senders with 0 DB writes & 0 turns.
    const senderId = msg.from_user_id?.trim() ?? ''
    if (!senderId || senderId !== account.ownerUserId) return

    const messageId =
      msg.message_id?.trim() ||
      msg.msg_id?.trim() ||
      msg.client_id?.trim() ||
      `${senderId}:${msg.create_time_ms ?? now}`

    if (!this.deps.weixinRepo.tryRecordInboundDedup(messageId, now)) return

    const prevSession = this.deps.weixinRepo.getSession(account.ilinkBotId, account.ownerUserId)
    const session = this.deps.weixinRepo.updateSessionContextFromInbound(
      account.ilinkBotId,
      account.ownerUserId,
      msg.context_token ?? null,
      now
    )
    if (
      prevSession &&
      (prevSession.contextWindowExpired || prevSession.consecutiveOutboundCount > 0)
    ) {
      this.deps.broadcastOverview()
    }

    const parsed = parseWeixinInboundItems(this.deps.weixinRepo, msg)

    if (!parsed.text && parsed.mediaItems.length === 0 && parsed.hasUntranscribedVoice) {
      await this.deps.outbound.sendDirectReply(
        'Voice messages without WeChat transcription are not supported yet. Please send text or enable voice-to-text in WeChat.',
        session.activeThreadId
      )
      return
    }
    if (!parsed.text && parsed.mediaItems.length === 0) return

    if (session.activeThreadId && parsed.text) {
      const handled = await tryHandleWeixinBlockingInteraction(
        {
          askUserCursors: this.askUserCursors,
          repository: this.deps.repository,
          turnRunner: this.deps.turnRunner,
          outbound: this.deps.outbound
        },
        session.activeThreadId,
        parsed.text
      )
      if (handled) return
    }

    let explicitDispatch: {
      readonly threadId: string
      readonly targetAgentId: string
      readonly bodyText: string
    } | null = null

    if (parsed.text && parsed.mediaItems.length === 0) {
      const slashResult = handleWeixinSlashOrMention(
        {
          repository: this.deps.repository,
          weixinRepo: this.deps.weixinRepo,
          turnRunner: this.deps.turnRunner,
          broadcast: this.deps.broadcast,
          broadcastOverview: this.deps.broadcastOverview,
          now: this.deps.now
        },
        account,
        session,
        parsed.text
      )
      if (slashResult.handled) {
        if (slashResult.replyText) {
          await this.deps.outbound.sendDirectReply(slashResult.replyText, session.activeThreadId)
          return
        }
        if (slashResult.dispatch) explicitDispatch = slashResult.dispatch
      }
    }

    const target = explicitDispatch ?? this.resolveDefaultOrActiveTarget(account, parsed.text, now)
    if (!target) {
      await this.deps.outbound.sendDirectReply(
        formatNoProjectGuidance(this.deps.repository.listProjects(false))
      )
      return
    }

    const downloaded = await downloadWeixinInboundAttachments({
      paths: this.deps.paths,
      account,
      threadId: target.threadId,
      items: parsed.mediaItems,
      fetchImpl: this.deps.fetchImpl
    })

    const contentParts: string[] = []
    if (parsed.quotedText) contentParts.push(`[Quoted] ${parsed.quotedText}`)
    if (target.bodyText) contentParts.push(target.bodyText)
    if (downloaded.skippedNotes.length > 0) contentParts.push(...downloaded.skippedNotes)
    const finalContent = contentParts.join('\n\n').trim()
    if (!finalContent && downloaded.saved.length === 0) return

    this.deps.turnRunner.sendUserMessage({
      threadId: target.threadId,
      content: finalContent,
      targetAgentId: target.targetAgentId,
      forceTargetAgentId: true,
      ...(downloaded.saved.length > 0 ? { attachments: downloaded.saved } : {}),
      origin: {
        provider: 'weixin',
        externalMessageId: messageId,
        externalChatId: account.ownerUserId,
        senderTrustTier: 'owner'
      }
    })
  }

  private resolveDefaultOrActiveTarget(
    account: WeixinAccountRecord,
    bodyText: string,
    now: number
  ): {
    readonly threadId: string
    readonly targetAgentId: string
    readonly bodyText: string
  } | null {
    const session = this.deps.weixinRepo.getSession(account.ilinkBotId, account.ownerUserId)
    if (session?.activeProjectId && session.activeThreadId) {
      const project = this.deps.repository.getProjectById(session.activeProjectId)
      const thread = this.deps.repository.getThreadById(session.activeThreadId)
      if (project && thread && !isThreadArchived(thread)) {
        const agents = this.deps.repository.listProjectAgents(project.id)
        const preferred =
          (session.activeAgentId
            ? agents.find((a) => a.id === session.activeAgentId)
            : undefined) ??
          (thread.directAgentId ? agents.find((a) => a.id === thread.directAgentId) : undefined) ??
          (project.managerAgentId
            ? agents.find((a) => a.id === project.managerAgentId)
            : undefined) ??
          agents[0]
        if (preferred) return { threadId: thread.id, targetAgentId: preferred.id, bodyText }
      }
    }

    if (account.defaultProjectId) {
      const project = this.deps.repository.getProjectById(account.defaultProjectId)
      if (project) {
        const agents = this.deps.repository.listProjectAgents(project.id)
        const chosen: Agent | undefined =
          (account.defaultAgentId
            ? agents.find((a) => a.id === account.defaultAgentId)
            : undefined) ??
          (project.managerAgentId
            ? agents.find((a) => a.id === project.managerAgentId)
            : undefined) ??
          agents[0]
        if (chosen) {
          const direct: Thread | null = this.deps.repository.getOrCreateDirectThread(
            project.id,
            chosen.id
          )
          if (direct) {
            this.deps.broadcast({ kind: 'thread_updated', thread: direct })
            this.deps.weixinRepo.updateSessionPointer(
              account.ilinkBotId,
              account.ownerUserId,
              { activeProjectId: project.id, activeThreadId: direct.id, activeAgentId: chosen.id },
              now
            )
            this.deps.broadcastOverview()
            return { threadId: direct.id, targetAgentId: chosen.id, bodyText }
          }
        }
      }
    }

    return null
  }
}
