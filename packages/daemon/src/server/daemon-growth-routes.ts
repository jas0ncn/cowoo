import {
  AgentSkillSlugSchema,
  DistillThreadInputSchema,
  LocalSkillScopeSchema,
  PromoteAgentSkillInputSchema,
  RevertGrowthEventInputSchema,
  SystemAgentSessionStatusSchema,
  UpdateGrowthSettingsInputSchema,
  UpdateProjectDomainMapInputSchema,
  UpsertAgentSkillInputSchema,
  type Agent,
  type AgentGrowthEvent,
  type DaemonWsEvent
} from '@cowoo/shared'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AgentGrowthStore } from '../agents/agent-growth-store.js'
import {
  deleteAuditedAgentSkill,
  saveAuditedAgentSkill,
  saveAuditedDomainMap
} from '../agents/audited-growth-assets.js'
import type { AgentSkillStore } from '../agents/agent-skill-store.js'
import type { DistillationCoordinator } from '../agents/distillation-coordinator.js'
import type { DomainMapFreshnessMonitor } from '../agents/domain-map-freshness-monitor.js'
import type { ProjectDomainMapStore } from '../agents/project-domain-map-store.js'
import type { ProjectRepository } from '../db/project-repository.js'
import type { GrowthSettingsStore } from '../settings/growth-settings-store.js'
import { readJsonBody, readOptionalJsonBody } from './daemon-route-helpers.js'

const ReadAllEventsBodySchema = z.object({
  agentId: z.string().trim().min(1).optional(),
  projectId: z.string().trim().min(1).optional()
})

function parseOptionalInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const num = Number.parseInt(raw, 10)
  return Number.isFinite(num) ? num : undefined
}

const skillActor = (agent: Agent) => ({
  agentId: agent.id,
  projectId: agent.projectId,
  triggerSource: 'manual' as const
})

export interface GrowthRoutesDeps {
  readonly repository: ProjectRepository
  readonly domainMapStore: ProjectDomainMapStore
  readonly skillStore: AgentSkillStore
  readonly growthStore: AgentGrowthStore
  readonly growthSettingsStore: GrowthSettingsStore
  readonly freshnessMonitor: DomainMapFreshnessMonitor
  readonly distillationCoordinator: DistillationCoordinator
  readonly broadcast: (event: DaemonWsEvent) => void
}

export function registerGrowthRoutes(app: Hono, deps: GrowthRoutesDeps): void {
  const {
    repository,
    domainMapStore,
    skillStore,
    growthStore,
    growthSettingsStore,
    freshnessMonitor,
    distillationCoordinator,
    broadcast
  } = deps

  const publish = (event: AgentGrowthEvent) =>
    broadcast({ kind: 'agent_growth_event_created', event })

  app.get('/api/projects/:projectId/domain-map', async (c) => {
    const projectId = c.req.param('projectId')
    if (!repository.getProjectById(projectId)) return c.json({ error: 'Project not found' }, 404)
    const { content, updatedAt } = await domainMapStore.readWithMetadata(projectId)
    const freshness = freshnessMonitor.getCached(projectId)
    freshnessMonitor.observeProject(projectId)
    return c.json({ projectId, content, updatedAt, freshness })
  })

  app.put('/api/projects/:projectId/domain-map', async (c) => {
    const projectId = c.req.param('projectId')
    const project = repository.getProjectById(projectId)
    if (!project) return c.json({ error: 'Project not found' }, 404)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateProjectDomainMapInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const { updatedAt } = await saveAuditedDomainMap(
      domainMapStore,
      growthStore,
      {
        projectId,
        agentId:
          project.managerAgentId ?? repository.listProjectAgents(projectId)[0]?.id ?? 'project',
        triggerSource: 'manual'
      },
      parsed.data.content,
      publish
    )
    freshnessMonitor.scheduleCheck(projectId)
    return c.json({
      projectId,
      content: parsed.data.content,
      updatedAt,
      freshness: freshnessMonitor.getCached(projectId)
    })
  })

  app.post('/api/projects/:projectId/domain-map/check-freshness', async (c) => {
    const projectId = c.req.param('projectId')
    if (!repository.getProjectById(projectId)) return c.json({ error: 'Project not found' }, 404)
    const freshness = await freshnessMonitor.checkProject(projectId)
    return c.json({ projectId, freshness })
  })

  app.get('/api/agents/:agentId/skills', async (c) => {
    const agent = repository.getAgentById(c.req.param('agentId'))
    if (!agent) return c.json({ error: 'Agent not found' }, 404)
    const skills = await skillStore.listSkills(agent)
    const usage = growthStore.listSkillUsage({ scope: 'agent', ownerAgentId: agent.id })
    const prefix = `agent:${agent.id}:`
    const countBySlug = new Map(
      usage
        .filter((u) => u.skillKey.startsWith(prefix))
        .map((u) => [u.skillKey.slice(prefix.length), u.useCount])
    )
    return c.json({
      skills: skills.map((skill) => ({ ...skill, useCount: countBySlug.get(skill.slug) ?? 0 }))
    })
  })

  app.get('/api/agents/:agentId/skills/:slug', async (c) => {
    const agent = repository.getAgentById(c.req.param('agentId'))
    if (!agent) return c.json({ error: 'Agent not found' }, 404)
    const slug = AgentSkillSlugSchema.safeParse(c.req.param('slug'))
    if (!slug.success) return c.json({ error: slug.error.flatten() }, 400)
    const skill = await skillStore.readSkill(agent, slug.data)
    if (!skill) return c.json({ error: 'Skill not found' }, 404)
    const usage = growthStore
      .listSkillUsage({ scope: 'agent', ownerAgentId: agent.id })
      .find((entry) => entry.skillKey === `agent:${agent.id}:${skill.slug}`)
    return c.json({ skill: { ...skill, useCount: usage?.useCount ?? 0 } })
  })

  app.put('/api/agents/:agentId/skills/:slug', async (c) => {
    const agent = repository.getAgentById(c.req.param('agentId'))
    if (!agent) return c.json({ error: 'Agent not found' }, 404)
    const slug = AgentSkillSlugSchema.safeParse(c.req.param('slug'))
    if (!slug.success) return c.json({ error: slug.error.flatten() }, 400)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpsertAgentSkillInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    try {
      const skill = await saveAuditedAgentSkill(
        skillStore,
        growthStore,
        skillActor(agent),
        agent,
        slug.data,
        parsed.data,
        publish
      )
      return c.json({ skill })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.delete('/api/agents/:agentId/skills/:slug', async (c) => {
    const agent = repository.getAgentById(c.req.param('agentId'))
    if (!agent) return c.json({ error: 'Agent not found' }, 404)
    const slug = AgentSkillSlugSchema.safeParse(c.req.param('slug'))
    if (!slug.success) return c.json({ error: slug.error.flatten() }, 400)
    const removed = await deleteAuditedAgentSkill(
      skillStore,
      growthStore,
      skillActor(agent),
      agent,
      slug.data,
      publish
    )
    if (!removed) return c.json({ error: 'Skill not found' }, 404)
    return c.json({ ok: true })
  })

  app.post('/api/agents/:agentId/skills/:slug/promote', async (c) => {
    const agent = repository.getAgentById(c.req.param('agentId'))
    if (!agent) return c.json({ error: 'Agent not found' }, 404)
    const slug = AgentSkillSlugSchema.safeParse(c.req.param('slug'))
    if (!slug.success) return c.json({ error: slug.error.flatten() }, 400)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = PromoteAgentSkillInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)

    let destinationRoot: string | undefined
    if (parsed.data.target === 'project') {
      const project = agent.projectId ? repository.getProjectById(agent.projectId) : null
      if (!project) {
        return c.json({ error: 'Project repository unavailable for skill promotion.' }, 400)
      }
      const repo = parsed.data.repoName
        ? project.repos.find((item) => item.name === parsed.data.repoName)
        : project.repos[0]
      if (!repo) {
        return c.json({ error: 'Target repository not found in project.' }, 400)
      }
      destinationRoot = repo.path
    }

    try {
      const result = await skillStore.promoteSkill(
        agent,
        slug.data,
        parsed.data.target,
        destinationRoot
      )
      return c.json(result)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return c.json({ error: message }, message.startsWith('Skill not found:') ? 404 : 400)
    }
  })

  app.post('/api/threads/:threadId/distill', async (c) => {
    const threadId = c.req.param('threadId')
    if (!repository.getThreadById(threadId)) return c.json({ error: 'Thread not found' }, 404)
    const body = await readOptionalJsonBody(c)
    if (!body.ok) return body.response
    const parsed = DistillThreadInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    if (parsed.data.agentId && !repository.getAgentById(parsed.data.agentId)) {
      return c.json({ error: 'Agent not found' }, 404)
    }
    const result = await distillationCoordinator.distillThreadNow(threadId, parsed.data)
    return c.json(result)
  })

  app.get('/api/growth-events', (c) => {
    const unreadQuery = c.req.query('unreadOnly')
    const page = growthStore.listGrowthEvents({
      agentId: c.req.query('agentId') || undefined,
      projectId: c.req.query('projectId') || undefined,
      unreadOnly: unreadQuery === 'true' || unreadQuery === '1',
      limit: parseOptionalInt(c.req.query('limit')),
      offset: parseOptionalInt(c.req.query('offset'))
    })
    return c.json(page)
  })

  app.post('/api/growth-events/read-all', async (c) => {
    const body = await readOptionalJsonBody(c)
    if (!body.ok) return body.response
    const parsed = ReadAllEventsBodySchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const count = growthStore.markAllEventsRead(parsed.data)
    return c.json({ count })
  })

  app.get('/api/growth-events/:eventId/revisions', (c) => {
    const eventId = c.req.param('eventId')
    const event = growthStore.getGrowthEvent(eventId)
    if (!event) return c.json({ error: 'Growth event not found' }, 404)
    return c.json({ event, revisions: growthStore.listRevisionsForEvent(eventId) })
  })

  app.post('/api/growth-events/:eventId/read', (c) => {
    const event = growthStore.markEventRead(c.req.param('eventId'))
    if (!event) return c.json({ error: 'Growth event not found' }, 404)
    broadcast({ kind: 'agent_growth_event_updated', event })
    return c.json({ event })
  })

  app.post('/api/growth-events/:eventId/revert', async (c) => {
    const eventId = c.req.param('eventId')
    if (!growthStore.getGrowthEvent(eventId)) {
      return c.json({ error: 'Growth event not found' }, 404)
    }
    const revisions = growthStore.listRevisionsForEvent(eventId)
    if (revisions.length === 0) {
      return c.json({ error: 'Growth event has no available revisions' }, 410)
    }
    const body = await readOptionalJsonBody(c)
    if (!body.ok) return body.response
    const parsed = RevertGrowthEventInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)

    const result = await growthStore.revertGrowthEvent(eventId, parsed.data)
    if (result.status === 'reverted') {
      broadcast({ kind: 'agent_growth_event_updated', event: result.event })
      if (revisions.some((revision) => revision.afterScopeSummary != null)) {
        const agent = repository.getAgentById(result.event.agentId)
        if (agent) broadcast({ kind: 'agent_updated', agent })
      }
      if (
        result.event.projectId &&
        revisions.some((revision) => revision.assetKind === 'domain_map')
      ) {
        freshnessMonitor.scheduleCheck(result.event.projectId)
      }
    }
    return c.json(result)
  })

  app.get('/api/settings/growth', (c) => {
    return c.json({ settings: growthSettingsStore.get() })
  })

  app.put('/api/settings/growth', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateGrowthSettingsInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const settings = await growthSettingsStore.update(parsed.data)
    return c.json({ settings })
  })

  app.get('/api/skills/usage', (c) => {
    const scopeParsed = LocalSkillScopeSchema.optional().safeParse(
      c.req.query('scope') || undefined
    )
    if (!scopeParsed.success) return c.json({ error: scopeParsed.error.flatten() }, 400)
    const usage = growthStore.listSkillUsage({
      scope: scopeParsed.data,
      ownerAgentId: c.req.query('ownerAgentId') || undefined,
      limit: parseOptionalInt(c.req.query('limit'))
    })
    return c.json({ usage })
  })

  app.get('/api/system-sessions', (c) => {
    const statusParsed = SystemAgentSessionStatusSchema.optional().safeParse(
      c.req.query('status') || undefined
    )
    if (!statusParsed.success) return c.json({ error: statusParsed.error.flatten() }, 400)
    const page = growthStore.listSystemSessions({
      agentId: c.req.query('agentId') || undefined,
      projectId: c.req.query('projectId') || undefined,
      status: statusParsed.data,
      purpose: c.req.query('purpose') || undefined,
      limit: parseOptionalInt(c.req.query('limit')),
      offset: parseOptionalInt(c.req.query('offset'))
    })
    return c.json(page)
  })
}
