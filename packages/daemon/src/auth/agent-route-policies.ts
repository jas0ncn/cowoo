import { MEMORY_OPERATIONS, WOO_OPERATIONS } from '@cowoo/shared'
import { AGENT_INTEGRATION_ROUTE_POLICIES } from './agent-integration-route-policies.js'
import type { AgentRoutePolicy } from './agent-route-policy-types.js'

/**
 * Default-deny allowlist for `agent_turn` principals. Any `/api/*` endpoint absent from this map
 * is rejected with 403 Forbidden by `registerAgentRoutePolicyMiddleware`.
 */
export const AGENT_ROUTE_POLICIES: Readonly<Record<string, AgentRoutePolicy>> = {
  ...Object.fromEntries(
    MEMORY_OPERATIONS.flatMap(([capabilityId, method, path, , memoryAccess]) =>
      memoryAccess === 'desktop'
        ? []
        : [
            [
              method + ' ' + path,
              {
                capabilityId,
                scope: 'none',
                memoryAccess,
                effect: method === 'GET' ? 'read' : 'mutate',
                approval: method === 'GET' ? 'none' : 'in_ask_mode'
              } satisfies AgentRoutePolicy
            ]
          ]
    )
  ),
  'GET /health': { capabilityId: 'status.health', scope: 'none', effect: 'read' },
  'GET /api/cli/context': { capabilityId: 'cli.context', scope: 'none', effect: 'read' },
  'POST /api/woo/actions/list': {
    capabilityId: 'woo.list',
    scope: 'none',
    effect: 'read',
    disallowCollaborator: true,
    wooAction: 'list'
  },
  ...Object.fromEntries(
    WOO_OPERATIONS.map(({ name, method, path, capabilityId, effect }) => [
      method + ' ' + path,
      {
        capabilityId,
        scope: 'none',
        effect,
        wooAction: name,
        disallowCollaborator: true
      } satisfies AgentRoutePolicy
    ])
  ),
  'GET /api/projects': { capabilityId: 'project.list', scope: 'none', effect: 'read' },
  'GET /api/projects/:projectId/subdirectories': {
    capabilityId: 'project.subdirs',
    scope: 'project',
    effect: 'read',
    disallowHidden: true
  },
  'GET /api/projects/:projectId/threads': {
    capabilityId: 'thread.list',
    scope: 'project',
    effect: 'read'
  },
  'POST /api/projects/:projectId/threads': {
    capabilityId: 'thread.create',
    scope: 'project',
    effect: 'mutate',
    disallowHidden: true,
    requireActiveTurn: true,
    approval: 'in_ask_mode'
  },
  'PATCH /api/threads/:threadId': {
    capabilityId: 'thread.title',
    scope: 'thread',
    effect: 'mutate',
    disallowDirect: true,
    disallowHidden: true,
    approval: 'none'
  },
  'GET /api/threads/:threadId/publications': {
    capabilityId: 'thread.messages',
    scope: 'project_thread',
    effect: 'read',
    requireActiveTurn: true
  },
  'POST /api/threads/:threadId/publications': {
    capabilityId: 'thread.send',
    scope: 'project_thread',
    effect: 'mutate',
    requireActiveTurn: true,
    approval: 'none'
  },
  'POST /api/threads/:threadId/worktrees': {
    capabilityId: 'worktree.setup',
    scope: 'thread',
    effect: 'mutate',
    disallowDirect: true,
    disallowHidden: true,
    approval: 'in_ask_mode'
  },
  'GET /api/projects/:projectId/agents': {
    capabilityId: 'agent.list',
    scope: 'project',
    effect: 'read'
  },
  'POST /api/projects/:projectId/agents': {
    capabilityId: 'agent.create',
    scope: 'project',
    effect: 'mutate',
    requireManager: true,
    disallowHidden: true,
    requireHumanTriggered: true,
    approval: 'in_ask_mode'
  },
  'PUT /api/agents/:agentId/identity': {
    capabilityId: 'agent.update_identity',
    scope: 'self_agent',
    effect: 'mutate',
    disallowCollaborator: true,
    disallowHidden: true,
    approval: 'in_ask_mode'
  },
  'GET /api/agents/:agentId/memory': {
    capabilityId: 'memory.topics',
    scope: 'self_agent',
    memoryAccess: 'agent',
    effect: 'read'
  },
  'PUT /api/agents/:agentId/memory': {
    capabilityId: 'memory.write_index',
    scope: 'self_agent',
    memoryAccess: 'agent',
    effect: 'mutate',
    disallowCollaborator: true,
    approval: 'in_ask_mode'
  },
  'GET /api/agents/:agentId/memory/topics/:topic': {
    capabilityId: 'memory.read',
    scope: 'self_agent',
    memoryAccess: 'agent',
    effect: 'read'
  },
  'PUT /api/agents/:agentId/memory/topics/:topic': {
    capabilityId: 'memory.write',
    scope: 'self_agent',
    memoryAccess: 'agent',
    effect: 'mutate',
    disallowCollaborator: true,
    approval: 'in_ask_mode'
  },
  'DELETE /api/agents/:agentId/memory/topics/:topic': {
    capabilityId: 'memory.delete',
    scope: 'self_agent',
    memoryAccess: 'agent',
    effect: 'mutate',
    disallowCollaborator: true,
    approval: 'in_ask_mode'
  },
  'GET /api/projects/:projectId/domain-map': {
    capabilityId: 'domain_map.read',
    scope: 'project',
    effect: 'read'
  },
  'PUT /api/projects/:projectId/domain-map': {
    capabilityId: 'domain_map.write',
    scope: 'project',
    effect: 'mutate',
    disallowCollaborator: true,
    approval: 'in_ask_mode'
  },
  'GET /api/agents/:agentId/skills': {
    capabilityId: 'skill.list',
    scope: 'self_agent',
    effect: 'read'
  },
  'GET /api/agents/:agentId/skills/:slug': {
    capabilityId: 'skill.read',
    scope: 'self_agent',
    effect: 'read'
  },
  'PUT /api/agents/:agentId/skills/:slug': {
    capabilityId: 'skill.write',
    scope: 'self_agent',
    effect: 'mutate',
    disallowCollaborator: true,
    approval: 'in_ask_mode'
  },
  'DELETE /api/agents/:agentId/skills/:slug': {
    capabilityId: 'skill.delete',
    scope: 'self_agent',
    effect: 'mutate',
    disallowCollaborator: true,
    approval: 'in_ask_mode'
  },
  'POST /api/threads/:threadId/discussions': {
    capabilityId: 'discussion.start',
    scope: 'thread',
    effect: 'mutate',
    disallowDirect: true,
    disallowHidden: true,
    requireActiveTurn: true
  },
  'GET /api/threads/:threadId/discussions/active': {
    capabilityId: 'discussion.read',
    scope: 'thread',
    effect: 'read',
    disallowDirect: true,
    disallowHidden: true
  },
  'POST /api/threads/:threadId/discussions/active/messages': {
    capabilityId: 'discussion.send',
    scope: 'thread',
    effect: 'mutate',
    disallowDirect: true,
    disallowHidden: true,
    requireActiveTurn: true
  },
  'POST /api/threads/:threadId/discussions/active/close': {
    capabilityId: 'discussion.close',
    scope: 'thread',
    effect: 'mutate',
    disallowDirect: true,
    disallowHidden: true,
    requireActiveTurn: true
  },
  'GET /api/projects/:projectId/agents/:agentId/work': {
    capabilityId: 'work.mine',
    scope: 'self_agent',
    effect: 'read',
    disallowHidden: true
  },
  'GET /api/threads/:threadId/agents/:agentId/work': {
    capabilityId: 'work.thread',
    scope: 'project_thread',
    effect: 'read',
    disallowHidden: true
  },
  'GET /api/projects/:projectId/work': {
    capabilityId: 'work.project',
    scope: 'project',
    effect: 'read',
    requireManager: true,
    disallowHidden: true
  },
  ...AGENT_INTEGRATION_ROUTE_POLICIES
}
