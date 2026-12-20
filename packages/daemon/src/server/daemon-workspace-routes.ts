import { WOO_AGENT_ID } from '@cowoo/shared'
import type { MemoryRuntime } from './daemon-memory-runtime.js'
import { registerMemoryRoutes } from './daemon-memory-routes.js'
import type { ThreadArtifactService } from '../workspace/artifacts/thread-artifact-service.js'
import {
  CreateProjectAgentInputSchema,
  ReorderProjectAgentsInputSchema,
  SetAgentArchivedInputSchema,
  type DaemonWsEvent,
  type EngineKind,
  CreateProjectInputSchema,
  StartProjectFamiliarizationInputSchema,
  UpdateAgentInputSchema
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { ConnectorManager } from '../connectors/connector-manager.js'
import {
  listAffectedProjectIdsForAgent,
  reorderProjectAgents
} from '../agents/project-agent-order-store.js'
import { ProjectAlreadyExistsError } from '../db/project-conflict.js'
import type { ProjectRepository } from '../db/project-repository.js'
import { UnsupportedReasoningError } from '@cowoo/agent-engine'
import type { AgentGrowthStore } from '../agents/agent-growth-store.js'
import type { AgentMemoryStore } from '../agents/agent-memory-store.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { projectFamiliarizationPrompt } from '../agents/project-manager.js'
import { createManagedAgents } from '../agents/project-agent-store.js'
import { COWOO_MCP_TOOL_NAMES } from '../mcp/cowoo-mcp-contract.js'
import { executeCowooMcpTool } from '../mcp/cowoo-mcp-tool-executor.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { toolResultToJsonResponse } from './daemon-agent-rest-helpers.js'
import { readJsonBody, resolveAgentIdParam, resolveProjectIdParam } from './daemon-route-helpers.js'
import { listProjectSubdirectories } from '../workspace/thread-local-workspace.js'
import { scanProjectContent } from '../workspace/workspace-provisioner.js'

const UpdateAgentMemoryBodySchema = z.object({
  scopeSummary: z.string().max(160).optional(),
  identityMd: z.string().optional(),
  memoryIndexMd: z.string().optional()
})

const TopicMemoryBodySchema = z.object({ content: z.string() })

export function registerWorkspaceRoutes(
  app: Hono,
  deps: {
    readonly memory?: MemoryRuntime
    readonly artifactService?: ThreadArtifactService
    readonly db: DatabaseSync
    readonly paths?: CowooPaths
    readonly repository: ProjectRepository
    readonly memoryStore: AgentMemoryStore
    readonly growthStore?: AgentGrowthStore
    readonly turnRunner: ThreadTurnRunner
    readonly connectorManager?: ConnectorManager
    readonly selectManagerEngine: () => Promise<EngineKind>
    readonly broadcast: (event: DaemonWsEvent) => void
  }
): void {
  const { repository, memoryStore, broadcast, growthStore } = deps
  registerMemoryRoutes(app, { ...deps, ...deps.memory })
  const mutateAssets = <T>(write: () => Promise<T>) =>
    growthStore ? growthStore.withAssetMutation(write) : write()

  app.get('/api/projects', (c) => {
    return c.json({ projects: repository.listProjects() })
  })

  app.get('/api/projects/:projectId/subdirectories', async (c) => {
    const project = repository.getProjectById(resolveProjectIdParam(c))
    if (!project) return c.json({ error: 'Project not found' }, 404)
    const rootRepo = project.repos[0]
    if (!rootRepo) return c.json({ error: 'Project has no linked folder.' }, 400)
    const query = c.req.query('q') ?? undefined
    return c.json({
      rootPath: rootRepo.path,
      rootName: rootRepo.name,
      subdirectories: await listProjectSubdirectories(rootRepo.path, query)
    })
  })

  app.post('/api/projects', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = CreateProjectInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    try {
      const [engine, hasContent] = await Promise.all([
        deps.selectManagerEngine(),
        scanProjectContent(parsed.data.repoPaths)
      ])
      return c.json(repository.createProjectWithManager(parsed.data, engine, hasContent), 201)
    } catch (error) {
      if (error instanceof ProjectAlreadyExistsError) return c.json({ error: error.message }, 409)
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/projects/:projectId/lead/familiarization', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = StartProjectFamiliarizationInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)

    const project = repository.getProjectById(c.req.param('projectId'))
    if (!project?.managerAgentId) return c.json({ error: 'Project lead not found' }, 404)
    const manager = repository
      .listProjectAgents(project.id)
      .find((agent) => agent.id === project.managerAgentId)
    if (!manager) return c.json({ error: 'Project lead not found' }, 404)
    const thread = repository.getOrCreateDirectThread(project.id, manager.id)
    if (!thread) return c.json({ error: 'Project lead thread not found' }, 404)
    const hasContent = await scanProjectContent(project.repos.map((repo) => repo.path))
    // The welcome is a completed agent message without a completion timestamp.
    const hasStarted = deps.turnRunner
      .listThreadMessages(thread.id, 2)
      .some(
        (message) =>
          message.senderType !== 'agent' ||
          message.status !== 'done' ||
          message.completedAt !== null
      )
    if (!hasStarted && hasContent) {
      deps.turnRunner.startStreamingAgentMessage({
        project,
        thread,
        agent: manager,
        teammates: [manager],
        prompt: projectFamiliarizationPrompt(parsed.data.language),
        createdAt: Math.max(Date.now(), thread.createdAt + 1)
      })
    }
    return c.json({ thread })
  })

  app.get('/api/projects/:projectId/agents', (c) => {
    return c.json({ agents: repository.listProjectAgents(resolveProjectIdParam(c), true) })
  })

  app.put('/api/projects/:projectId/agents/order', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = ReorderProjectAgentsInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const projectId = c.req.param('projectId')
    const result = reorderProjectAgents(deps.db, projectId, parsed.data.agentIds)
    if ('error' in result) {
      if (result.error === 'not_found') return c.json({ error: 'Project not found' }, 404)
      return c.json({ error: 'Agent does not belong to this project' }, 400)
    }
    broadcast({ kind: 'project_agents_reordered', projectId, agentIds: result.agentIds })
    return c.json({ agents: result.agents, agentIds: result.agentIds })
  })

  app.post('/api/projects/:projectId/agents', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const principal = c.get('principal')
    if (principal?.kind === 'agent_turn') {
      if (!deps.paths) return c.json({ error: 'Daemon paths unavailable.' }, 500)
      const result = await executeCowooMcpTool(
        {
          db: deps.db,
          paths: deps.paths,
          memoryStore,
          repository,
          onCreateAgents: (manager, definitions) => {
            const created = createManagedAgents(
              deps.db,
              deps.paths!,
              memoryStore,
              principal.grant.caller.projectId,
              manager,
              definitions
            )
            for (const agent of created) broadcast({ kind: 'agent_updated', agent })
            return created
          }
        },
        principal.grant.caller,
        COWOO_MCP_TOOL_NAMES.createAgent,
        body.data
      )
      return toolResultToJsonResponse(c, result)
    }
    const parsed = CreateProjectAgentInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    try {
      const projectId = resolveProjectIdParam(c)
      const { welcomeMessage, ...fields } = parsed.data
      const input = { ...fields, scope: 'project' as const, projectId }
      const result = welcomeMessage
        ? repository.createAgentWithWelcome(projectId, input, welcomeMessage)
        : { agent: repository.createAgent(input) }
      return c.json(result, 201)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/agents', (c) =>
    c.json({ agents: repository.listAllAgents(c.req.query('includeArchived') !== 'false') })
  )

  app.get('/api/settings/archived-agents', (c) =>
    c.json({ agents: repository.listArchivedAgents() })
  )

  app.patch('/api/agents/:agentId/archive', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = SetAgentArchivedInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const result = repository.setAgentArchived(c.req.param('agentId'), parsed.data.archived)
    if ('error' in result) {
      if (result.error === 'not_found') return c.json(result, 404)
      if (result.error === 'builtin' || result.error === 'manager') return c.json(result, 403)
      return c.json(result, 409)
    }
    broadcast({ kind: 'agent_updated', agent: result.agent })
    if (parsed.data.archived) {
      void deps.connectorManager?.onAgentArchived(result.agent.id)
    } else {
      deps.connectorManager?.onAgentRestored(result.agent.id)
      for (const projectId of listAffectedProjectIdsForAgent(deps.db, result.agent)) {
        broadcast({
          kind: 'project_agents_reordered',
          projectId,
          agentIds: repository.listProjectAgents(projectId, false).map((agent) => agent.id)
        })
      }
    }
    return c.json(result)
  })

  app.patch('/api/agents/:agentId', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateAgentInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    try {
      const updated = repository.updateAgentConfig(c.req.param('agentId'), parsed.data)
      if (!updated) {
        return c.json({ error: 'Agent not found' }, 404)
      }
      broadcast({ kind: 'agent_updated', agent: updated })
      return c.json({ agent: updated })
    } catch (error) {
      if (error instanceof UnsupportedReasoningError) return c.json({ error: error.message }, 400)
      throw error
    }
  })

  app.get('/api/agents/:agentId/memory', async (c) => {
    const agent = repository.getAgentById(resolveAgentIdParam(c))
    if (!agent || agent.id === WOO_AGENT_ID) {
      return c.json({ error: 'Agent not found' }, 404)
    }
    return c.json({
      agent,
      identityMd: await memoryStore.readIdentity(agent),
      memoryIndexMd: await memoryStore.readMemoryIndex(agent),
      topics: await memoryStore.listTopics(agent)
    })
  })

  app.put('/api/agents/:agentId/memory', async (c) => {
    const agent = repository.getAgentById(resolveAgentIdParam(c))
    if (!agent || agent.id === WOO_AGENT_ID) {
      return c.json({ error: 'Agent not found' }, 404)
    }
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateAgentMemoryBodySchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    await mutateAssets(async () => {
      if (parsed.data.identityMd !== undefined) {
        await memoryStore.writeIdentity(agent, parsed.data.identityMd)
      }
      if (parsed.data.memoryIndexMd !== undefined) {
        await memoryStore.writeMemoryIndex(agent, parsed.data.memoryIndexMd)
      }
      if (parsed.data.scopeSummary !== undefined) {
        repository.updateAgentScopeSummary(agent.id, parsed.data.scopeSummary)
      }
    })
    const updated = repository.getAgentById(agent.id) ?? agent
    return c.json({
      agent: updated,
      identityMd: await memoryStore.readIdentity(updated),
      memoryIndexMd: await memoryStore.readMemoryIndex(updated),
      topics: await memoryStore.listTopics(updated)
    })
  })

  app.get('/api/agents/:agentId/memory/topics/:topic', async (c) => {
    const agent = repository.getAgentById(resolveAgentIdParam(c))
    if (!agent || agent.id === WOO_AGENT_ID) return c.json({ error: 'Agent not found' }, 404)
    const topic = c.req.param('topic')
    const content = await memoryStore.readTopicMemory(agent, topic)
    if (content === null) return c.json({ error: 'Memory topic not found' }, 404)
    return c.json({ topic, content })
  })

  app.put('/api/agents/:agentId/memory/topics/:topic', async (c) => {
    const agent = repository.getAgentById(resolveAgentIdParam(c))
    if (!agent || agent.id === WOO_AGENT_ID) return c.json({ error: 'Agent not found' }, 404)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = TopicMemoryBodySchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    try {
      await mutateAssets(() =>
        memoryStore.writeTopicMemory(agent, c.req.param('topic'), parsed.data.content)
      )
      return c.json({ ok: true })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.delete('/api/agents/:agentId/memory/topics/:topic', async (c) => {
    const agent = repository.getAgentById(resolveAgentIdParam(c))
    if (!agent || agent.id === WOO_AGENT_ID) return c.json({ error: 'Agent not found' }, 404)
    try {
      const deleted = await mutateAssets(() =>
        memoryStore.deleteTopicMemory(agent, c.req.param('topic'))
      )
      if (!deleted) return c.json({ error: 'Memory topic not found' }, 404)
      return c.json({ ok: true })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/projects/:projectId/agents/:agentId/direct-thread', (c) => {
    const thread = repository.getOrCreateDirectThread(
      c.req.param('projectId'),
      c.req.param('agentId')
    )
    if (!thread) return c.json({ error: 'Agent not found in project' }, 404)
    const project = repository.getProjectById(thread.projectId)
    if (project) void deps.artifactService?.captureBaselineAsync(project, thread).catch(() => {})
    if (thread.status === 'running') {
      deps.turnRunner.reconcileStaleRunningThreads?.([thread.id])
      return c.json({ thread: repository.getThreadById(thread.id) ?? thread })
    }
    return c.json({ thread })
  })
}
