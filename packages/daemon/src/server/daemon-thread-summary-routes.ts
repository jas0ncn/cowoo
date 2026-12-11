import { z } from 'zod'
import type { Hono } from 'hono'
import type { ProjectRepository } from '../db/project-repository.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'

const StatusSummaryQuerySchema = z.object({
  since: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .refine((value) => Number.isSafeInteger(value), 'Invalid since timestamp')
    .optional()
})

export function registerThreadSummaryRoutes(
  app: Hono,
  deps: {
    readonly repository: ProjectRepository
    readonly turnRunner: ThreadTurnRunner
  }
): void {
  const { repository, turnRunner } = deps

  app.get('/api/direct-threads/summary', (c) => {
    const parsed = StatusSummaryQuerySchema.safeParse({ since: c.req.query('since') })
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    turnRunner.reconcileStaleRunningThreads?.()
    return c.json({ summaries: repository.listDirectThreadSummaries(parsed.data.since ?? 0) })
  })

  app.get('/api/threads/status-summary', (c) => {
    const parsed = StatusSummaryQuerySchema.safeParse({ since: c.req.query('since') })
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    turnRunner.reconcileStaleRunningThreads?.()
    const summaries = repository.listThreadStatusSummaries(parsed.data.since ?? 0)
    const activeThreadIds = new Set(summaries.map((summary) => summary.threadId))
    const pendingInteractions = turnRunner
      .listAllInteractions()
      .filter((interaction) => activeThreadIds.has(interaction.threadId))
    return c.json({ summaries, pendingInteractions })
  })
}
