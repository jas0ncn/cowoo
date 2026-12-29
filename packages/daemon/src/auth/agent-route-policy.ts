import { MEMORY_OPERATIONS } from '@cowoo/shared'
import { canUseWooAction } from '../woo/woo-access.js'
import { AGENT_ROUTE_POLICIES } from './agent-route-policies.js'
import type { AgentPolicyEvalContext, AgentRoutePolicy } from './agent-route-policy-types.js'
import type { TurnCallerContext } from './turn-credentials.js'

export { AGENT_ROUTE_POLICIES } from './agent-route-policies.js'
export type {
  AgentPolicyEvalContext,
  AgentRouteApproval,
  AgentRouteEffect,
  AgentRoutePolicy,
  AgentRouteScope
} from './agent-route-policy-types.js'

export interface CompiledRouteMatcher {
  readonly method: string
  readonly routePattern: string
  readonly segments: readonly string[]
  readonly policy: AgentRoutePolicy
}

function compileRouteMatchers(): readonly CompiledRouteMatcher[] {
  const matchers: CompiledRouteMatcher[] = []
  for (const [key, policy] of Object.entries(AGENT_ROUTE_POLICIES)) {
    const spaceIdx = key.indexOf(' ')
    const method = key.slice(0, spaceIdx)
    const routePattern = key.slice(spaceIdx + 1)
    const segments = routePattern.split('/').filter(Boolean)
    matchers.push({ method, routePattern, segments, policy })
  }
  // Prefer concrete segments over `:param` segments when patterns share length.
  return matchers.toSorted((a, b) => {
    if (a.segments.length !== b.segments.length) return b.segments.length - a.segments.length
    const aDynamic = a.segments.filter((s) => s.startsWith(':')).length
    const bDynamic = b.segments.filter((s) => s.startsWith(':')).length
    return aDynamic - bDynamic
  })
}

const COMPILED_MATCHERS = compileRouteMatchers()

export interface MatchedAgentRoutePolicy {
  readonly routePattern: string
  readonly policy: AgentRoutePolicy
  readonly params: Readonly<Record<string, string>>
}

export function matchAgentRoutePolicy(
  method: string,
  path: string
): MatchedAgentRoutePolicy | null {
  const upperMethod = method.toUpperCase()
  const pathSegments = path.split('/').filter(Boolean)
  for (const candidate of COMPILED_MATCHERS) {
    if (candidate.method !== upperMethod) continue
    if (candidate.segments.length !== pathSegments.length) continue
    const params: Record<string, string> = {}
    let matched = true
    for (let i = 0; i < candidate.segments.length; i += 1) {
      const patternSeg = candidate.segments[i]!
      const actualSeg = pathSegments[i]!
      if (patternSeg.startsWith(':')) {
        try {
          params[patternSeg.slice(1)] = decodeURIComponent(actualSeg)
        } catch {
          matched = false
          break
        }
      } else if (patternSeg !== actualSeg) {
        matched = false
        break
      }
    }
    if (matched) {
      return { routePattern: candidate.routePattern, policy: candidate.policy, params }
    }
  }
  return null
}

export function resolveScopedParam(
  caller: TurnCallerContext,
  kind: 'project' | 'thread' | 'agent',
  rawValue: string
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string } {
  if (kind === 'project') {
    if (rawValue === 'current' || rawValue === caller.projectId) {
      return { ok: true, value: caller.projectId }
    }
    return { ok: false, error: 'Agent turn cannot access another project.' }
  }
  if (kind === 'thread') {
    if (rawValue === 'current' || rawValue === caller.threadId) {
      return { ok: true, value: caller.threadId }
    }
    return { ok: false, error: 'Agent turn cannot access another thread on this endpoint.' }
  }
  if (rawValue === 'me' || rawValue === caller.agentId) {
    return { ok: true, value: caller.agentId }
  }
  return { ok: false, error: 'Agent turn cannot act as another agent.' }
}

export function validateRouteParamsScope(
  policy: AgentRoutePolicy,
  caller: TurnCallerContext,
  params: Readonly<Record<string, string>>
): { readonly ok: true } | { readonly ok: false; readonly error: string } {
  if (params.projectId !== undefined && policy.scope !== 'none') {
    const res = resolveScopedParam(caller, 'project', params.projectId)
    if (!res.ok) return res
  }
  if (
    params.agentId !== undefined &&
    (policy.scope === 'self_agent' || policy.scope === 'project_thread')
  ) {
    const res = resolveScopedParam(caller, 'agent', params.agentId)
    if (!res.ok) return res
  }
  if (params.threadId !== undefined && policy.scope === 'thread') {
    const res = resolveScopedParam(caller, 'thread', params.threadId)
    if (!res.ok) return res
  }
  return { ok: true }
}

export function evaluateAgentRouteAccess(
  policy: AgentRoutePolicy,
  ctx: AgentPolicyEvalContext
): { readonly allowed: true } | { readonly allowed: false; readonly error: string } {
  const { wooAction, memoryAccess } = policy
  if (
    ctx.isWooSession &&
    (policy.capabilityId === 'session.read' || policy.capabilityId === 'session.search')
  ) {
    return ctx.wooRole === 'owner' &&
      ctx.hasAuthorizedSessions &&
      !ctx.isRemoteOrigin &&
      !ctx.isCollaborator &&
      !ctx.nativeGroupBotId
      ? { allowed: true }
      : { allowed: false, error: 'Session access requires a local Woo owner turn with references.' }
  }
  if (memoryAccess) {
    const owner = ctx.isWooSession && ctx.wooRole === 'owner'
    if (
      ctx.isCollaborator ||
      ctx.isRemoteOrigin ||
      (ctx.isHidden && !owner) ||
      ctx.nativeGroupBotId ||
      !ctx.isHumanTriggered ||
      (ctx.isWooSession
        ? !owner || memoryAccess === 'agent'
        : memoryAccess === 'owner' || memoryAccess === 'woo')
    ) {
      return { allowed: false, error: 'Memory is unavailable for this turn.' }
    }
  }
  if (
    wooAction &&
    (!ctx.wooRole || (wooAction !== 'list' && !canUseWooAction(ctx.wooRole, wooAction)))
  ) {
    return { allowed: false, error: 'Action unavailable for this turn.' }
  }
  if (
    ctx.isWooSession &&
    !wooAction &&
    !memoryAccess &&
    policy.capabilityId !== 'cli.context' &&
    policy.capabilityId !== 'status.health'
  ) {
    return { allowed: false, error: 'This operation is unavailable in an isolated Woo turn.' }
  }
  if (policy.disallowHidden && ctx.isHidden) {
    return { allowed: false, error: 'This operation is unavailable in a Feishu group turn.' }
  }
  if (policy.disallowDirect && ctx.isDirect) {
    return { allowed: false, error: 'This operation is unavailable in a direct chat.' }
  }
  if (policy.requireNativeGroupBot && !ctx.nativeGroupBotId) {
    return { allowed: false, error: 'Channel history requires an active native group turn.' }
  }
  if (policy.disallowCollaborator && ctx.isCollaborator) {
    return { allowed: false, error: 'This operation is restricted for external collaborators.' }
  }
  if (policy.disallowRemoteOrigin && ctx.isRemoteOrigin) {
    return {
      allowed: false,
      error:
        'This connector security action cannot be initiated from a remote chat turn. Please complete it directly on Cowoo Desktop.'
    }
  }
  if (policy.requireManager && !ctx.isManager) {
    return {
      allowed: false,
      error: 'Only the current project coordinator may perform this action.'
    }
  }
  if (policy.requireActiveTurn && !ctx.isActiveTurn) {
    return { allowed: false, error: 'This operation requires an active agent turn.' }
  }
  if (policy.requireHumanTriggered && !ctx.isHumanTriggered) {
    return {
      allowed: false,
      error: 'This operation requires an active human-triggered turn.'
    }
  }
  if (policy.requireBrowserEnabled && !ctx.browserEnabled) {
    return { allowed: false, error: 'Cowoo browser access is disabled for this turn.' }
  }
  return { allowed: true }
}

export function listPermittedCapabilities(ctx: AgentPolicyEvalContext): string[] {
  const permitted: string[] = []
  for (const policy of Object.values(AGENT_ROUTE_POLICIES)) {
    if (!evaluateAgentRouteAccess(policy, ctx).allowed) continue
    if (policy.visibleWhen && !policy.visibleWhen(ctx)) continue
    permitted.push(policy.capabilityId)
  }
  return permitted
}

export function listAllCapabilities(): string[] {
  return Object.values(AGENT_ROUTE_POLICIES)
    .filter((policy) => !policy.wooAction && policy.memoryAccess !== 'woo')
    .map((policy) => policy.capabilityId)
    .concat(MEMORY_OPERATIONS.filter((op) => op[4] === 'desktop').map((op) => op[0]))
}
