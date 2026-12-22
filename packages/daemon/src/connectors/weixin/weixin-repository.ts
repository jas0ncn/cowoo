import {
  isThreadArchived,
  type WeixinActiveTarget,
  type WeixinConnectorOverview
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../../db/project-repository.js'
import {
  WEIXIN_ACCOUNT_ID,
  WEIXIN_OUTBOUND_QUOTA_LIMIT,
  WEIXIN_PROVIDER,
  WeixinAccountStore,
  type WeixinAccountRecord
} from './weixin-account-store.js'
import { WeixinSessionStore, type WeixinSessionRecord } from './weixin-session-store.js'

export {
  WEIXIN_ACCOUNT_ID,
  WEIXIN_OUTBOUND_QUOTA_LIMIT,
  WEIXIN_PROVIDER,
  type WeixinAccountRecord,
  type WeixinSessionRecord
}

export class WeixinRepository {
  readonly accounts: WeixinAccountStore
  readonly sessions: WeixinSessionStore

  constructor(db: DatabaseSync) {
    this.accounts = new WeixinAccountStore(db)
    this.sessions = new WeixinSessionStore(db)
  }

  getAccount = () => this.accounts.getAccount()
  upsertAccount: WeixinAccountStore['upsertAccount'] = (...a) => this.accounts.upsertAccount(...a)
  updateAccountStatus: WeixinAccountStore['updateAccountStatus'] = (...a) =>
    this.accounts.updateAccountStatus(...a)
  updateAccountCursor: WeixinAccountStore['updateAccountCursor'] = (...a) =>
    this.accounts.updateAccountCursor(...a)
  updateAccountSettings: WeixinAccountStore['updateAccountSettings'] = (...a) =>
    this.accounts.updateAccountSettings(...a)
  deleteAccountAndSessions = () => this.accounts.deleteAccountAndSessions()

  getSession = (botId: string, userId: string) => this.sessions.getSession(botId, userId)
  ensureSession: WeixinSessionStore['ensureSession'] = (...a) => this.sessions.ensureSession(...a)
  updateSessionContextFromInbound: WeixinSessionStore['updateSessionContextFromInbound'] = (...a) =>
    this.sessions.updateSessionContextFromInbound(...a)
  updateSessionPointer: WeixinSessionStore['updateSessionPointer'] = (...a) =>
    this.sessions.updateSessionPointer(...a)
  incrementConsecutiveOutbound: WeixinSessionStore['incrementConsecutiveOutbound'] = (...a) =>
    this.sessions.incrementConsecutiveOutbound(...a)
  markContextWindowExpired: WeixinSessionStore['markContextWindowExpired'] = (...a) =>
    this.sessions.markContextWindowExpired(...a)
  updateTypingTicket: WeixinSessionStore['updateTypingTicket'] = (...a) =>
    this.sessions.updateTypingTicket(...a)
  tryRecordInboundDedup: WeixinSessionStore['tryRecordInboundDedup'] = (...a) =>
    this.sessions.tryRecordInboundDedup(...a)
  recordOutboundMessage: WeixinSessionStore['recordOutboundMessage'] = (...a) =>
    this.sessions.recordOutboundMessage(...a)
  lookupQuotedMessagePreview: WeixinSessionStore['lookupQuotedMessagePreview'] = (...a) =>
    this.sessions.lookupQuotedMessagePreview(...a)

  getOwnerSession(): WeixinSessionRecord | null {
    const account = this.getAccount()
    return account ? this.getSession(account.ilinkBotId, account.ownerUserId) : null
  }

  buildOverview(repository: ProjectRepository, now = Date.now()): WeixinConnectorOverview {
    const account = this.getAccount()
    if (!account) {
      return {
        provider: 'weixin',
        status: 'disconnected',
        enabled: false,
        ilinkBotId: null,
        ownerUserId: null,
        tokenHint: '',
        pausedUntil: null,
        contextWindowExpired: false,
        consecutiveOutboundCount: 0,
        outboundQuotaLimit: WEIXIN_OUTBOUND_QUOTA_LIMIT,
        defaultProjectId: null,
        defaultAgentId: null,
        activeTarget: null,
        lastError: null,
        updatedAt: now
      }
    }

    const session = this.getSession(account.ilinkBotId, account.ownerUserId)
    let activeTarget: WeixinActiveTarget | null = null

    if (session?.activeProjectId && session.activeThreadId) {
      const project = repository.getProjectById(session.activeProjectId)
      const thread = repository.getThreadById(session.activeThreadId)
      if (!project || !thread || isThreadArchived(thread)) {
        this.updateSessionPointer(
          account.ilinkBotId,
          account.ownerUserId,
          { activeProjectId: null, activeThreadId: null, activeAgentId: null },
          now
        )
      } else {
        const agentId =
          session.activeAgentId ?? thread.directAgentId ?? project.managerAgentId ?? null
        const agent = agentId ? repository.getAgentById(agentId) : null
        activeTarget = {
          projectId: project.id,
          projectName: project.name,
          threadId: thread.id,
          threadTitle: thread.title,
          isDirect: Boolean(thread.directAgentId),
          agentId: agent && !agent.archivedAt ? agent.id : null,
          agentName: agent && !agent.archivedAt ? agent.name : null
        }
      }
    }

    return {
      provider: 'weixin',
      status: account.status,
      enabled: account.enabled,
      ilinkBotId: account.ilinkBotId,
      ownerUserId: account.ownerUserId,
      tokenHint: account.tokenHint,
      pausedUntil: account.pausedUntil,
      contextWindowExpired: session?.contextWindowExpired ?? false,
      consecutiveOutboundCount: session?.consecutiveOutboundCount ?? 0,
      outboundQuotaLimit: WEIXIN_OUTBOUND_QUOTA_LIMIT,
      defaultProjectId: account.defaultProjectId,
      defaultAgentId: account.defaultAgentId,
      activeTarget,
      lastError: account.lastError,
      updatedAt: account.updatedAt
    }
  }
}
