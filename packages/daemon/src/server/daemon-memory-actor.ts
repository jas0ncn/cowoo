import type { DatabaseSync } from 'node:sqlite'
import type { Context } from 'hono'
import { WOO_AGENT_ID, type MemoryCapability } from '@cowoo/shared'
import { MemoryError, localOwner, validProject, validAgent } from '../memory/memory-reader.js'
import type { MemoryWriter } from '../memory/memory-store.js'
import { ownerRequest } from '../woo/learning-evidence.js'
import { evaluateAgentRouteAccess, matchAgentRoutePolicy } from '../auth/agent-route-policy.js'
import { buildAgentPolicyEvalContext } from './daemon-cli-context-routes.js'

export type Actor =
  | Exclude<MemoryWriter, { role: 'patrol' | 'woo' }>
  | { role: 'woo'; allProjects: true }
export const desktop = { role: 'desktop', subject: localOwner } as const

export function actorFor(c: Context, db: DatabaseSync, capability: MemoryCapability): Actor {
  const principal = c.get('principal')
  if (!principal) throw new MemoryError('forbidden')
  if (principal.kind === 'master') {
    if (capability === 'profile.update') throw new MemoryError('forbidden')
    return desktop
  }
  const matched = matchAgentRoutePolicy(c.req.method, c.req.path)
  const ctx = buildAgentPolicyEvalContext({ db }, principal.grant)
  if (
    !matched ||
    matched.policy.capabilityId !== capability ||
    !evaluateAgentRouteAccess(matched.policy, ctx).allowed
  )
    throw new MemoryError('forbidden')
  if (ctx.wooRole === 'owner') {
    ownerRequest(db, ctx.caller.sourceMessageId)
    return { role: 'woo', allProjects: true }
  }
  const { agentId, projectId } = ctx.caller
  if (
    agentId === WOO_AGENT_ID ||
    !validProject(db, projectId) ||
    !validAgent(db, agentId, projectId)
  )
    throw new MemoryError('forbidden')
  return { role: 'agent', agentId, projectId }
}
