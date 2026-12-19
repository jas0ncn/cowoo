import { WOO_PLAN_OPERATIONS } from '@cowoo/shared'
import { planTools, runPlanAction } from '../woo/planner/plan-actions.js'
import type { PlanStore } from '../woo/planner/plan-store.js'
import { canUseWooAction, wooRole } from '../woo/woo-access.js'
import { WOO_PUBLISH_UPDATE, publishWooUpdate } from '../woo/woo-session-mcp.js'
import type { WooSessionService } from '../woo/woo-session.js'
import {
  PROFILE_LEARNING_TOOLS,
  callProfileLearningTool
} from '../woo/profile-learning-mcp-tools.js'
import type { ProfileLearningLedger } from '../woo/profile-learning-ledger.js'
import { patrolTools, runPatrolAction } from '../woo/planner/patrol-actions.js'
import {
  REPORT_TO_WOO,
  REPORT_TO_WOO_TOOL,
  handleWooReport
} from '../woo/follow-ups/follow-up-report.js'

import type { FollowUpPatrol } from '../woo/follow-ups/follow-up-patrol.js'
import { isProjectManager } from '../mcp/cowoo-mcp-caller.js'
import { isWooCaller, isWooScope } from '../woo/woo-identity.js'
import { PrivateInquiryStore } from '../woo/private-inquiry-store.js'
import type { PrivateInquiryService } from '../woo/private-inquiry-service.js'
import {
  PRIVATE_INQUIRY_RECIPIENT_TOOLS,
  createPrivateInquiryMcpTools
} from '../mcp/private-inquiry-mcp-tools.js'
import type { CowooMcpToolDefinition, CowooMcpToolResult } from '../mcp/cowoo-mcp-tool-executor.js'
import type { DatabaseSync } from 'node:sqlite'
import type { CowooMcpCallerContext, CowooMcpExecutorDeps } from '../mcp/cowoo-mcp-tool-executor.js'

export interface WooMcpRoutesDeps {
  readonly db: DatabaseSync
  readonly planner?: { store: PlanStore; changed: () => void }
  readonly wooSession?: WooSessionService
  readonly privateInquiries?: PrivateInquiryService
  readonly followUps?: {
    readonly store: PlanStore
    readonly patrol: FollowUpPatrol
    readonly changed: () => void
  }
  readonly profileLedger?: ProfileLearningLedger
  readonly wooTools?: {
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

export function createWooMcpHandlers(deps: WooMcpRoutesDeps) {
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
  const wooAuthorized = (caller: CowooMcpCallerContext) =>
    isWooCaller(db, caller, deps.canUseTurnConversation?.(caller) === true) &&
    deps.getActiveTurnOrigin?.(caller)?.senderTrustTier !== 'collaborator'

  function listScopedTools(
    caller: CowooMcpCallerContext
  ): readonly CowooMcpToolDefinition[] | undefined {
    if (isWooScope(caller)) {
      const tools = !wooAuthorized(caller)
        ? []
        : [
            ...(deps.planner ? planTools : []),
            ...(deps.wooTools?.list() ?? []),
            ...(inquiryTools?.wooList() ?? []),
            ...(deps.followUps ? patrolTools : []),
            ...(deps.profileLedger ? PROFILE_LEARNING_TOOLS : []),
            ...(deps.wooSession?.isInternalResponse(caller.sourceMessageId)
              ? [WOO_PUBLISH_UPDATE]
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
    return reporter ? [...tools, REPORT_TO_WOO_TOOL] : tools
  }

  function available(caller: CowooMcpCallerContext) {
    if (deps.getActiveTurnOrigin?.(caller)?.senderTrustTier === 'collaborator') return []
    const role = wooRole(db, caller)
    const tools = listScopedTools(caller) ?? addReporterTool(caller, [])
    return tools.filter((tool) => canUseWooAction(role, tool.name))
  }

  async function call(
    caller: CowooMcpCallerContext,
    name: string,
    args: unknown
  ): Promise<CowooMcpToolResult | undefined> {
    if (!available(caller).some((tool) => tool.name === name)) return undefined
    if (isWooScope(caller)) {
      if (wooAuthorized(caller)) {
        if (name === WOO_PUBLISH_UPDATE.name && deps.wooSession) {
          return publishWooUpdate(deps.wooSession, caller, args)
        }
        const op = WOO_PLAN_OPERATIONS.find((entry) => entry.name === name)
        if (op && deps.planner) {
          const row = db
            .prepare(
              "SELECT request_message_id AS id FROM woo_turns WHERE response_message_id=? AND state='running' AND source_message_id IS NULL"
            )
            .get(caller.sourceMessageId)
          if (typeof row?.id !== 'string') return undefined
          try {
            const result = runPlanAction(deps.planner.store, op.kind, op.action, args, row.id)
            if (op.effect === 'mutate') deps.planner.changed()
            return { content: [{ type: 'text', text: JSON.stringify(result) }] }
          } catch (error) {
            return {
              isError: true,
              content: [
                { type: 'text', text: error instanceof Error ? error.message : String(error) }
              ]
            }
          }
        }
        if (deps.followUps && patrolTools.some((tool) => tool.name === name)) {
          try {
            const result = await runPatrolAction(
              deps.followUps,
              deps.privateInquiries,
              wooRole(db, caller),
              caller.sourceMessageId,
              name,
              args
            )
            deps.followUps.changed()
            return { content: [{ type: 'text', text: JSON.stringify(result) }] }
          } catch (error) {
            return { isError: true, content: [{ type: 'text', text: String(error) }] }
          }
        }
        const learned =
          deps.profileLedger &&
          (await callProfileLearningTool(
            db,
            deps.profileLedger,
            name,
            args ?? {},
            caller.sourceMessageId
          ))
        if (learned) return learned
        if (inquiryTools?.isWooTool(name)) {
          return inquiryTools.wooCall(caller, name, args)
        }
        if (deps.wooTools) return deps.wooTools.call(caller, name, args)
      }
      return {
        isError: true,
        content: [{ type: 'text', text: 'This tool is unavailable in the Woo session.' }]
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
    if (name === REPORT_TO_WOO) {
      // Identity comes from the authenticated active turn, never from arguments or names.
      if (!deps.followUps || deps.canUseTurnConversation?.(caller) !== true) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Reporting is unavailable.' }]
        }
      }
      const reported = await handleWooReport(db, deps.followUps.patrol, caller, args)
      if (!reported.isError) deps.followUps.changed()
      return reported
    }
  }

  return {
    available,
    call,
    isIsolated: (caller: CowooMcpCallerContext) =>
      isWooScope(caller) || privateInquiries.isPrivateThread(caller.threadId)
  }
}
