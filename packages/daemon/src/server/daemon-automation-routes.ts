import {
  CreateAutomationInputSchema,
  UpdateAutomationInputSchema,
  type DaemonWsEvent
} from '@cowoo/shared'
import type { Hono } from 'hono'
import {
  resolveAutomationCreateRunContext,
  resolveAutomationUpdateRunContext
} from '../automations/automation-run-context.js'
import type { AutomationScheduler } from '../automations/automation-scheduler.js'
import type { AutomationStore } from '../automations/automation-store.js'
import { readJsonBody } from './daemon-route-helpers.js'

function resolveAutomationThreadId(
  threadId: string | null | undefined,
  callerThreadId: string
): string | null | undefined {
  if (threadId === 'current') {
    return callerThreadId
  }
  return threadId
}

export function registerAutomationRoutes(
  app: Hono,
  deps: {
    readonly store: AutomationStore
    readonly scheduler: AutomationScheduler
    readonly broadcast: (event: DaemonWsEvent) => void
  }
): void {
  const { store, scheduler, broadcast } = deps

  app.get('/api/automations', (c) => {
    const principal = c.get('principal')
    const allProjects = c.req.query('allProjects') === 'true'
    const projectId =
      c.req.query('projectId') ||
      (principal?.kind === 'agent_turn' && !allProjects
        ? principal.grant.caller.projectId
        : undefined)
    const agentId = c.req.query('agentId') || undefined
    return c.json({ automations: store.list(projectId, agentId) })
  })

  app.post('/api/automations', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const principal = c.get('principal')
    const parsed = CreateAutomationInputSchema.safeParse(
      principal?.kind === 'agent_turn'
        ? { ...body.data, projectId: principal.grant.caller.projectId }
        : body.data
    )
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    try {
      const caller = principal?.kind === 'agent_turn' ? principal.grant.caller : null
      const automation = caller
        ? store.create({
            ...parsed.data,
            ...resolveAutomationCreateRunContext(
              parsed.data.runContext,
              resolveAutomationThreadId(parsed.data.threadId, caller.threadId),
              caller.threadId
            ),
            createdBy: 'agent' as const
          })
        : store.create(parsed.data)
      broadcast({ kind: 'automation_updated', automation })
      return c.json({ automation }, 201)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.patch('/api/automations/:automationId', async (c) => {
    const automationId = c.req.param('automationId')
    const principal = c.get('principal')
    const existing = store.get(automationId)
    if (
      principal?.kind === 'agent_turn' &&
      (!existing || existing.projectId !== principal.grant.caller.projectId)
    ) {
      return c.json({ error: 'Automation not found' }, 404)
    }
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateAutomationInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    try {
      const caller = principal?.kind === 'agent_turn' ? principal.grant.caller : null
      const automation =
        caller && existing
          ? store.update(automationId, {
              ...parsed.data,
              ...resolveAutomationUpdateRunContext(
                existing,
                parsed.data.runContext,
                resolveAutomationThreadId(parsed.data.threadId, caller.threadId),
                caller.threadId
              )
            })
          : store.update(automationId, parsed.data)
      if (!automation) return c.json({ error: 'Automation not found' }, 404)
      broadcast({ kind: 'automation_updated', automation })
      return c.json({ automation })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.delete('/api/automations/:automationId', (c) => {
    const automationId = c.req.param('automationId')
    const principal = c.get('principal')
    if (principal?.kind === 'agent_turn') {
      const existing = store.get(automationId)
      if (!existing || existing.projectId !== principal.grant.caller.projectId) {
        return c.json({ error: 'Automation not found' }, 404)
      }
    }
    if (!store.delete(automationId)) {
      return c.json({ error: 'Automation not found' }, 404)
    }
    broadcast({ kind: 'automation_deleted', automationId })
    return c.json({ ok: true })
  })

  app.post('/api/automations/:automationId/run', (c) => {
    const automationId = c.req.param('automationId')
    const principal = c.get('principal')
    if (principal?.kind === 'agent_turn') {
      const existing = store.get(automationId)
      if (!existing || existing.projectId !== principal.grant.caller.projectId) {
        return c.json({ error: 'Automation not found' }, 404)
      }
    }
    try {
      const result = scheduler.runNow(automationId)
      return c.json(result, 202)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return c.json({ error: message }, message.includes('not found') ? 404 : 409)
    }
  })

  app.get('/api/automations/:automationId/runs', (c) => {
    const automation = store.get(c.req.param('automationId'))
    if (!automation) return c.json({ error: 'Automation not found' }, 404)
    return c.json({ runs: store.listRuns(automation.id) })
  })
}
