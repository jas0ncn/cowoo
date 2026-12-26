import { inspectWooLearning } from '../woo/woo-memory-learning.js'
import { MemoryError } from '../memory/memory-reader.js'
import { ownerRequest, temporary, unsafeMemory } from '../woo/learning-evidence.js'
import { readJsonBody } from './daemon-route-helpers.js'
import { MEMORY_OPERATIONS, MemoryProfileUpdateSchema } from '@cowoo/shared'
import { z } from 'zod'
import { wooRole } from '../woo/woo-access.js'
import type { DatabaseSync } from 'node:sqlite'
import type { Hono } from 'hono'
import {
  evaluateAgentRouteAccess,
  listAllCapabilities,
  listPermittedCapabilities,
  matchAgentRoutePolicy,
  validateRouteParamsScope,
  type AgentPolicyEvalContext
} from '../auth/agent-route-policy.js'
import type { TurnCallerContext, TurnGrant } from '../auth/turn-credentials.js'
import type { SessionContextService } from '../chat/session-history/session-context-loader.js'
import { inspectGlobalCliInstall, installGlobalCliSymlink } from '../cli/cli-path-installer.js'
import { isWooScope } from '../woo/woo-identity.js'
import { PrivateInquiryStore } from '../woo/private-inquiry-store.js'
import { isHiddenThread } from '../connectors/connector-native-group-visibility.js'
import type { LocalApprovalRequest } from '../coordinator/turns/pending-interaction-registry.js'
import { isDirectThread, isProjectManager } from '../mcp/cowoo-mcp-caller.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { hasThreadAttachments } from '../workspace/thread-attachments.js'

export interface CliContextRouteDeps {
  readonly db: DatabaseSync
  readonly paths?: CowooPaths
  readonly sessionContextService?: SessionContextService
  readonly requestLocalApproval?: (
    params: LocalApprovalRequest
  ) => Promise<'allow_once' | 'allow_always' | 'deny'>
}

function hasRemoteUserOrigin(db: DatabaseSync, caller: TurnCallerContext): boolean {
  const row = db
    .prepare(
      `SELECT origin_json FROM messages
       WHERE thread_id = ? AND sender_type = 'user'
         AND created_at <= COALESCE((SELECT created_at FROM messages WHERE id = ?), 9223372036854775807)
       ORDER BY created_at DESC, rowid DESC
       LIMIT 1`
    )
    .get(caller.threadId, caller.sourceMessageId) as { origin_json: string | null } | undefined
  return row?.origin_json != null
}

function isTurnAnchorStreaming(db: DatabaseSync, caller: TurnCallerContext): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM messages
         WHERE id = ? AND thread_id = ? AND sender_agent_id = ?
           AND turn_anchor = 1 AND status = 'streaming'`
      )
      .get(caller.sourceMessageId, caller.threadId, caller.agentId)
  )
}

function isHumanTriggeredStreamingTurn(db: DatabaseSync, caller: TurnCallerContext): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM messages m JOIN threads t ON t.id = m.thread_id
         WHERE t.project_id = ? AND t.id = ? AND m.id = ?
           AND m.sender_type = 'agent' AND m.sender_agent_id = ? AND m.status = 'streaming'
           AND EXISTS (
             SELECT 1 FROM messages u WHERE u.thread_id = m.thread_id
               AND u.sender_type = 'user' AND u.created_at <= m.created_at
           )`
      )
      .get(caller.projectId, caller.threadId, caller.sourceMessageId, caller.agentId)
  )
}

export function buildAgentPolicyEvalContext(
  deps: CliContextRouteDeps,
  grant: TurnGrant
): AgentPolicyEvalContext {
  const { db, sessionContextService } = deps
  const { caller } = grant
  const isolated =
    isWooScope(caller) || new PrivateInquiryStore(db).isPrivateThread(caller.threadId)
  const isManager = isProjectManager(db, caller)
  return {
    caller,
    permissionMode: grant.permissionMode,
    browserEnabled: grant.browser,
    isManager,
    isDirect: isDirectThread(db, caller.threadId),
    isHidden: isHiddenThread(db, caller.threadId),
    isWooSession: isolated,
    wooRole: isolated ? wooRole(db, caller) : isManager ? 'manager' : undefined,
    isCollaborator: grant.origin?.senderTrustTier === 'collaborator',
    isRemoteOrigin: Boolean(grant.origin) || hasRemoteUserOrigin(db, caller),
    isActiveTurn: isTurnAnchorStreaming(db, caller),
    isHumanTriggered: grant.humanTriggered === true || isHumanTriggeredStreamingTurn(db, caller),
    nativeGroupBotId: grant.origin?.nativeGroupBotId,
    hasAttachments: hasThreadAttachments(db, caller.threadId),
    hasAuthorizedSessions: Boolean(
      sessionContextService?.hasAuthorizedSessionsForThread(caller.threadId)
    )
  }
}

/**
 * Enforces default-deny routing and 7-dimensional policy checks for `agent_turn` principals
 * across all `/api/*` endpoints (excluding public `/api/media/*`).
 */
export function registerAgentRoutePolicyMiddleware(app: Hono, deps: CliContextRouteDeps): void {
  app.use('/api/*', async (c, next) => {
    if (/^\/api\/media\/[a-f0-9]{64}$/.test(c.req.path)) {
      return next()
    }
    const principal = c.get('principal')
    if (principal?.kind !== 'agent_turn') {
      return next()
    }

    const matched = matchAgentRoutePolicy(c.req.method, c.req.path)
    if (!matched) {
      return c.json({ error: 'This endpoint is not permitted for an agent turn.' }, 403)
    }

    const scopeCheck = validateRouteParamsScope(
      matched.policy,
      principal.grant.caller,
      matched.params
    )
    if (!scopeCheck.ok) {
      return c.json({ error: scopeCheck.error }, 403)
    }

    const evalCtx = buildAgentPolicyEvalContext(deps, principal.grant)
    const access = evaluateAgentRouteAccess(matched.policy, evalCtx)
    if (!access.allowed) {
      return c.json({ error: access.error }, 403)
    }

    const needsApproval =
      matched.policy.approval === 'always' ||
      (matched.policy.approval === 'in_ask_mode' && evalCtx.permissionMode === 'ask')
    if (needsApproval) {
      // Avoid prompting for writes that cannot pass the owner evidence check.
      const capability = matched.policy.capabilityId
      if (
        evalCtx.wooRole === 'owner' &&
        (capability === 'memory.learn' || capability === 'profile.update')
      ) {
        const body = await readJsonBody(c)
        if (!body.ok) return body.response
        try {
          const responseId = evalCtx.caller.sourceMessageId
          if (capability === 'memory.learn') {
            const request = inspectWooLearning(deps.db, responseId, body.data)
            if ('status' in request) return c.json(request)
          } else {
            MemoryProfileUpdateSchema.parse(body.data)
            const { text } = ownerRequest(deps.db, responseId)
            if (temporary(text) || unsafeMemory(text)) throw new MemoryError('forbidden')
          }
        } catch (error) {
          if (error instanceof z.ZodError)
            return c.json({ status: 'invalid', error: 'invalid' }, 400)
          if (error instanceof MemoryError)
            return c.json({ status: 'forbidden', error: 'forbidden' }, 403)
          throw error
        }
      }
      if (!deps.requestLocalApproval) {
        return c.json({ error: 'Local approval is unavailable for this turn.' }, 403)
      }
      const decision = await deps.requestLocalApproval({
        threadId: evalCtx.caller.threadId,
        messageId: evalCtx.caller.sourceMessageId,
        agentId: evalCtx.caller.agentId,
        title: `Allow ${matched.policy.capabilityId}`,
        action: matched.policy.capabilityId,
        detail: `${c.req.method} ${c.req.path}`
      })
      if (decision === 'deny') {
        return c.json({ error: 'Action denied by user.' }, 403)
      }
    }

    return next()
  })
}

export function registerHiddenThreadGuard(app: Hono, db: DatabaseSync): void {
  app.use('/api/threads/:threadId/*', async (c, next) => {
    const threadIdParam = c.req.param('threadId')
    const principal = c.get('principal')
    const resolvedThreadId =
      principal?.kind === 'agent_turn' && threadIdParam === 'current'
        ? principal.grant.caller.threadId
        : threadIdParam
    if (isHiddenThread(db, resolvedThreadId)) {
      if (
        principal?.kind !== 'agent_turn' ||
        principal.grant.caller.threadId !== resolvedThreadId
      ) {
        return c.json({ error: 'Thread not found' }, 404)
      }
    }
    return next()
  })
}

export function setupCliPolicyAndContext(app: Hono, deps: CliContextRouteDeps): void {
  registerAgentRoutePolicyMiddleware(app, deps)
  registerCliContextRoutes(app, deps)
}

export function registerCliContextRoutes(app: Hono, deps: CliContextRouteDeps): void {
  app.get('/api/cli/context', (c) => {
    const principal = c.get('principal')
    const schema = c.req.query('schema')
    if (schema) {
      const allowed =
        principal?.kind === 'agent_turn'
          ? listPermittedCapabilities(buildAgentPolicyEvalContext(deps, principal.grant))
          : listAllCapabilities()
      const op = MEMORY_OPERATIONS.find((entry) => entry[0] === schema)
      if (!op || !allowed.includes(schema)) return c.json({ error: 'Command unavailable.' }, 403)
      return c.json({
        command: schema.replace('.', ' '),
        inputSchema: z.toJSONSchema(op[3], { io: 'input' })
      })
    }
    if (principal?.kind !== 'agent_turn') {
      return c.json({
        principal: 'master',
        capabilities: listAllCapabilities()
      })
    }
    const ctx = buildAgentPolicyEvalContext(deps, principal.grant)
    return c.json({
      principal: 'agent_turn',
      caller: ctx.caller,
      isManager: ctx.isManager,
      wooRole: ctx.wooRole,
      isDirect: ctx.isDirect,
      isHidden: ctx.isHidden,
      permissionMode: ctx.permissionMode,
      browserEnabled: ctx.browserEnabled,
      trustTier: principal.grant.origin?.senderTrustTier ?? null,
      capabilities: listPermittedCapabilities(ctx)
    })
  })

  app.get('/api/settings/cli', async (c) => {
    if (!deps.paths) {
      return c.json({ error: 'Daemon paths unavailable.' }, 500)
    }

    return c.json(await inspectGlobalCliInstall(deps.paths))
  })

  app.post('/api/settings/cli/install', async (c) => {
    if (!deps.paths) {
      return c.json({ error: 'Daemon paths unavailable.' }, 500)
    }

    try {
      return c.json(await installGlobalCliSymlink(deps.paths))
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 409)
    }
  })
}
