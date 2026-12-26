import { WOO_AGENT_ID } from '@cowoo/shared'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { AgentMemoryExposureRecord, AgentMemoryStore } from '../agents/agent-memory-store.js'
import type { ProjectRepository } from '../db/project-repository.js'
import { MemoryError } from '../memory/memory-reader.js'
import { assertCanTrackMemoryRead, trackMemoryRead } from '../memory/memory-session-policy.js'
import { readJsonBody, resolveAgentIdParam } from './daemon-route-helpers.js'

const UpdateAgentMemoryBodySchema = z.object({
  scopeSummary: z.string().max(160).optional(),
  identityMd: z.string().optional(),
  memoryIndexMd: z.string().optional()
})

const UpdateAgentIdentityBodySchema = z.object({
  scopeSummary: z.string().max(160).optional(),
  identityMd: z.string().optional()
})

const TopicMemoryBodySchema = z.object({ content: z.string() })

function memoryErrorStatus(error: MemoryError): 400 | 403 | 404 | 409 {
  if (error.status === 'forbidden') return 403
  if (error.status === 'conflict') return 409
  if (error.status === 'not_found') return 404
  return 400
}

function respondMemoryError(c: Context, error: unknown, fallbackStatus: 400 | 500 = 400) {
  if (error instanceof MemoryError) {
    return c.json({ error: error.message }, memoryErrorStatus(error))
  }
  if (fallbackStatus === 500) throw error
  return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
}

async function trackAndVerifyAgentRead(
  c: Context,
  record: AgentMemoryExposureRecord | null,
  readCurrent: () => AgentMemoryExposureRecord | null
): Promise<void> {
  const principal = c.get('principal')
  if (principal?.kind !== 'agent_turn' || !record) return
  const { threadId, agentId, sourceMessageId } = principal.grant.caller
  await trackMemoryRead([threadId, agentId, sourceMessageId].join(':'), [record])
  if (readCurrent()?.revision !== record.revision) {
    throw new MemoryError('conflict')
  }
}

export function registerAgentMemoryRoutes(
  app: Hono,
  deps: {
    readonly repository: ProjectRepository
    readonly memoryStore: AgentMemoryStore
    readonly mutateAssets: <T>(write: () => Promise<T>) => Promise<T>
  }
): void {
  const { repository, memoryStore, mutateAssets } = deps

  app.put('/api/agents/:agentId/identity', async (c) => {
    const agent = repository.getAgentById(resolveAgentIdParam(c))
    if (!agent || agent.id === WOO_AGENT_ID) {
      return c.json({ error: 'Agent not found' }, 404)
    }
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateAgentIdentityBodySchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    await mutateAssets(async () => {
      if (parsed.data.identityMd !== undefined) {
        await memoryStore.writeIdentity(agent, parsed.data.identityMd)
      }
      if (parsed.data.scopeSummary !== undefined) {
        repository.updateAgentScopeSummary(agent.id, parsed.data.scopeSummary)
      }
    })
    const updated = repository.getAgentById(agent.id) ?? agent
    return c.json({
      agent: updated,
      identityMd: await memoryStore.readIdentity(updated)
    })
  })

  app.get('/api/agents/:agentId/memory', async (c) => {
    const agent = repository.getAgentById(resolveAgentIdParam(c))
    if (!agent || agent.id === WOO_AGENT_ID) {
      return c.json({ error: 'Agent not found' }, 404)
    }
    const identityMd = await memoryStore.readIdentity(agent)
    const indexRecord =
      c.get('principal')?.kind === 'agent_turn' ? memoryStore.readMemoryIndexRecord(agent) : null
    const memoryIndexMd = await memoryStore.readMemoryIndex(agent)
    try {
      await trackAndVerifyAgentRead(c, indexRecord, () => memoryStore.readMemoryIndexRecord(agent))
    } catch (error) {
      return respondMemoryError(c, error, 500)
    }
    return c.json({
      agent,
      identityMd,
      memoryIndexMd,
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
    const principal = c.get('principal')
    const allowRestore = principal?.kind !== 'agent_turn'
    if (principal?.kind === 'agent_turn') {
      const turnKey = [
        principal.grant.caller.threadId,
        principal.grant.caller.agentId,
        principal.grant.caller.sourceMessageId
      ].join(':')
      try {
        if (parsed.data.memoryIndexMd !== undefined) {
          assertCanTrackMemoryRead(turnKey, [], 1)
        } else {
          const existingIndex = memoryStore.readMemoryIndexRecord(agent)
          if (existingIndex) assertCanTrackMemoryRead(turnKey, [existingIndex])
        }
      } catch (error) {
        return respondMemoryError(c, error)
      }
    }
    try {
      await mutateAssets(async () => {
        if (parsed.data.memoryIndexMd !== undefined) {
          await memoryStore.writeMemoryIndex(agent, parsed.data.memoryIndexMd, { allowRestore })
        }
        if (parsed.data.identityMd !== undefined) {
          await memoryStore.writeIdentity(agent, parsed.data.identityMd)
        }
        if (parsed.data.scopeSummary !== undefined) {
          repository.updateAgentScopeSummary(agent.id, parsed.data.scopeSummary)
        }
      })
    } catch (error) {
      return respondMemoryError(c, error)
    }
    const updated = repository.getAgentById(agent.id) ?? agent
    const indexRecord =
      c.get('principal')?.kind === 'agent_turn' ? memoryStore.readMemoryIndexRecord(updated) : null
    const memoryIndexMd = await memoryStore.readMemoryIndex(updated)
    try {
      await trackAndVerifyAgentRead(c, indexRecord, () =>
        memoryStore.readMemoryIndexRecord(updated)
      )
    } catch (error) {
      return respondMemoryError(c, error, 500)
    }
    return c.json({
      agent: updated,
      identityMd: await memoryStore.readIdentity(updated),
      memoryIndexMd,
      topics: await memoryStore.listTopics(updated)
    })
  })

  app.get('/api/agents/:agentId/memory/topics/:topic', async (c) => {
    const agent = repository.getAgentById(resolveAgentIdParam(c))
    if (!agent || agent.id === WOO_AGENT_ID) return c.json({ error: 'Agent not found' }, 404)
    const topic = c.req.param('topic')
    let record: AgentMemoryExposureRecord | null = null
    let content: string | null = null
    try {
      record =
        c.get('principal')?.kind === 'agent_turn'
          ? memoryStore.readTopicMemoryRecord(agent, topic)
          : null
      content = await memoryStore.readTopicMemory(agent, topic)
    } catch (error) {
      return respondMemoryError(c, error)
    }
    if (content === null) return c.json({ error: 'Memory topic not found' }, 404)
    try {
      await trackAndVerifyAgentRead(c, record, () =>
        memoryStore.readTopicMemoryRecord(agent, topic)
      )
    } catch (error) {
      return respondMemoryError(c, error, 500)
    }
    return c.json({ topic, content })
  })

  app.put('/api/agents/:agentId/memory/topics/:topic', async (c) => {
    const agent = repository.getAgentById(resolveAgentIdParam(c))
    if (!agent || agent.id === WOO_AGENT_ID) return c.json({ error: 'Agent not found' }, 404)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = TopicMemoryBodySchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const allowRestore = c.get('principal')?.kind !== 'agent_turn'
    try {
      await mutateAssets(() =>
        memoryStore.writeTopicMemory(agent, c.req.param('topic'), parsed.data.content, {
          allowRestore
        })
      )
      return c.json({ ok: true })
    } catch (error) {
      return respondMemoryError(c, error)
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
      return respondMemoryError(c, error)
    }
  })
}
