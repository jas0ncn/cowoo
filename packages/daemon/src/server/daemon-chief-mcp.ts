import { CHIEF_PUBLISH_UPDATE, publishChiefUpdate } from '../chief/chief-session-mcp.js'
import type { ChiefSessionService } from '../chief/chief-session.js'
import {
  PROFILE_LEARNING_TOOLS,
  callProfileLearningTool
} from '../chief/profile-learning-mcp-tools.js'
import type { ProfileLearningLedger } from '../chief/profile-learning-ledger.js'
import { FOLLOW_UP_TOOLS, callFollowUpTool } from '../chief/follow-ups/follow-up-mcp-tools.js'
import {
  REPORT_TO_CHIEF,
  REPORT_TO_CHIEF_TOOL,
  handleChiefReport
} from '../chief/follow-ups/follow-up-report.js'
import type { FollowUpsStore } from '../chief/follow-ups-store.js'
import type { FollowUpPatrol } from '../chief/follow-ups/follow-up-patrol.js'
import { isProjectManager } from '../mcp/cowoo-mcp-caller.js'
import { isChiefCaller, isChiefScope } from '../chief/chief-identity.js'
import { PrivateInquiryStore } from '../chief/private-inquiry-store.js'
import type { PrivateInquiryService } from '../chief/private-inquiry-service.js'
import {
  PRIVATE_INQUIRY_RECIPIENT_TOOLS,
  createPrivateInquiryMcpTools
} from '../mcp/private-inquiry-mcp-tools.js'
import type { CowooMcpToolDefinition, CowooMcpToolResult } from '../mcp/cowoo-mcp-tool-executor.js'
import type { DatabaseSync } from 'node:sqlite'
import type { CowooMcpCallerContext, CowooMcpExecutorDeps } from '../mcp/cowoo-mcp-tool-executor.js'

export interface ChiefMcpRoutesDeps {
  readonly db: DatabaseSync
  readonly chiefSession?: ChiefSessionService
  readonly privateInquiries?: PrivateInquiryService
  readonly followUps?: {
    readonly store: FollowUpsStore
    readonly patrol: FollowUpPatrol
    readonly changed: () => void
  }
  readonly profileLedger?: ProfileLearningLedger
  readonly chiefTools?: {
    readonly list: () => readonly CowooMcpToolDefinition[]
    readonly call: (
      caller: CowooMcpCallerContext,
      name: string,
      args: unknown
    ) => CowooMcpToolResult | Promise<CowooMcpToolResult>
  }
  readonly canUseTurnConversation?: (caller: CowooMcpCallerContext) => boolean
  readonly getActiveTurnOrigin?: CowooMcpExecutorDeps['getActiveTurnOrigin']
}

export function createChiefMcpHandlers(deps: ChiefMcpRoutesDeps) {
  const { db } = deps
  const privateInquiries = new PrivateInquiryStore(db)
  const inquiryTools = deps.privateInquiries
    ? createPrivateInquiryMcpTools(deps.privateInquiries)
    : undefined
  const recipientAuthorized = (caller: CowooMcpCallerContext) => {
    const info = privateInquiries.sessionInfo(caller.threadId)
    return Boolean(
      info &&
      info.recipientAgentId === caller.agentId &&
      info.projectId === caller.projectId &&
      deps.canUseTurnConversation?.(caller) === true
    )
  }
  const chiefAuthorized = (caller: CowooMcpCallerContext) =>
    isChiefCaller(db, caller, deps.canUseTurnConversation?.(caller) === true) &&
    deps.getActiveTurnOrigin?.(caller)?.senderTrustTier !== 'collaborator'

  function listScopedTools(
    caller: CowooMcpCallerContext
  ): readonly CowooMcpToolDefinition[] | undefined {
    if (isChiefScope(caller)) {
      const tools = !chiefAuthorized(caller)
        ? []
        : [
            ...(deps.chiefTools?.list() ?? []),
            ...(inquiryTools?.chiefList() ?? []),
            ...(deps.followUps ? FOLLOW_UP_TOOLS : []),
            ...(deps.profileLedger ? PROFILE_LEARNING_TOOLS : []),
            ...(deps.chiefSession?.isInternalResponse(caller.sourceMessageId)
              ? [CHIEF_PUBLISH_UPDATE]
              : [])
          ]
      return tools
    }
    if (privateInquiries.isPrivateThread(caller.threadId)) {
      return inquiryTools && recipientAuthorized(caller) ? PRIVATE_INQUIRY_RECIPIENT_TOOLS : []
    }
  }

  function addReporterTool(
    caller: CowooMcpCallerContext,
    tools: readonly CowooMcpToolDefinition[]
  ) {
    const reporter =
      deps.followUps &&
      deps.canUseTurnConversation?.(caller) === true &&
      isProjectManager(db, caller)
    return reporter ? [...tools, REPORT_TO_CHIEF_TOOL] : tools
  }

  async function call(
    caller: CowooMcpCallerContext,
    name: string,
    args: unknown
  ): Promise<CowooMcpToolResult | undefined> {
    if (isChiefScope(caller)) {
      if (chiefAuthorized(caller)) {
        if (name === CHIEF_PUBLISH_UPDATE.name && deps.chiefSession) {
          return publishChiefUpdate(deps.chiefSession, caller, args)
        }
        const followUp =
          deps.followUps && (await callFollowUpTool(deps.followUps.store, name, args ?? {}))
        if (followUp) {
          deps.followUps!.changed()
          return followUp
        }
        const learned =
          deps.profileLedger &&
          (await callProfileLearningTool(db, deps.profileLedger, name, args ?? {}))
        if (learned) return learned
        if (inquiryTools?.isChiefTool(name)) {
          return inquiryTools.chiefCall(caller, name, args)
        }
        if (deps.chiefTools) return deps.chiefTools.call(caller, name, args)
      }
      return {
        isError: true,
        content: [{ type: 'text', text: 'This tool is unavailable in the Chief session.' }]
      }
    }
    if (privateInquiries.isPrivateThread(caller.threadId)) {
      if (
        inquiryTools &&
        PRIVATE_INQUIRY_RECIPIENT_TOOLS.some((tool) => tool.name === name) &&
        recipientAuthorized(caller)
      ) {
        return inquiryTools.recipientCall(caller, name, args)
      }
      return {
        isError: true,
        content: [{ type: 'text', text: 'This tool is unavailable in private inquiries.' }]
      }
    }
    if (name === REPORT_TO_CHIEF) {
      // Identity comes from the authenticated active turn, never from arguments or names.
      if (!deps.followUps || deps.canUseTurnConversation?.(caller) !== true) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Reporting is unavailable.' }]
        }
      }
      const reported = await handleChiefReport(db, deps.followUps.patrol, caller, args)
      if (!reported.isError) deps.followUps.changed()
      return reported
    }
  }

  return {
    listScopedTools,
    addReporterTool,
    call,
    isIsolated: (caller: CowooMcpCallerContext) =>
      isChiefScope(caller) || privateInquiries.isPrivateThread(caller.threadId)
  }
}
