import {
  diagnosticErrorCode,
  CreateThreadInputSchema,
  InteractionResponseInputSchema,
  isThreadArchived,
  SendMessageInputSchema,
  SetupThreadWorktreeInputSchema,
  ThreadMessageCursorSchema,
  UpdateThreadAgentOptionsInputSchema,
  usageRepositoryCount,
  type DaemonWsEvent
} from '@cowoo/shared'
import { z } from 'zod'
import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import { updateThreadAgentOptionsRow } from '../chat/threads/thread-agent-options-store.js'
import { getHandoffById } from '../coordinator/handoffs/handoff-dispatcher.js'
import { listThreadMessagePage } from '../chat/messages/thread-message-store.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { SessionContextService } from '../chat/session-history/session-context-loader.js'
import { withGitMutation } from '../workspace/git-command-runner.js'
import { collectThreadGitDiff } from '../workspace/thread-git-diff.js'
import { basename, join } from 'node:path'
import {
  ensureLocalThreadWorkspace,
  resolveThreadCreateLocalSubpath
} from '../workspace/thread-local-workspace.js'
import {
  provisionThreadWorktrees,
  removeThreadWorktrees
} from '../workspace/thread-worktree-manager.js'
import type { DaemonLogWriter } from './daemon-log.js'
import { readJsonBody } from './daemon-route-helpers.js'
import { registerThreadAttachmentRoutes } from './daemon-thread-attachment-routes.js'
import { registerThreadLifecycleRoutes } from './daemon-thread-lifecycle-routes.js'

export function registerThreadRoutes(
  app: Hono,
  deps: {
    readonly paths: CowooPaths
    readonly db: DatabaseSync
    readonly repository: ProjectRepository
    readonly turnRunner: ThreadTurnRunner
    readonly sessionContextService?: SessionContextService
    readonly log?: DaemonLogWriter
    readonly broadcast: (event: DaemonWsEvent) => void
  }
): void {
  const { paths, db, repository, turnRunner, sessionContextService, broadcast } = deps

  const DirectThreadSummaryQuerySchema = z.object({
    since: z
      .string()
      .regex(/^\d+$/)
      .transform(Number)
      .refine((value) => Number.isSafeInteger(value), 'Invalid since timestamp')
      .optional()
  })

  app.get('/api/direct-threads/summary', (c) => {
    const parsed = DirectThreadSummaryQuerySchema.safeParse({ since: c.req.query('since') })
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    return c.json({ summaries: repository.listDirectThreadSummaries(parsed.data.since ?? 0) })
  })

  app.get('/api/projects/:projectId/threads', (c) => {
    return c.json({ threads: repository.listProjectThreads(c.req.param('projectId')) })
  })

  app.post('/api/projects/:projectId/threads', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = CreateThreadInputSchema.safeParse({
      ...body.data,
      projectId: c.req.param('projectId')
    })
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const project = repository.getProjectById(parsed.data.projectId)
    if (!project) return c.json({ error: 'Project not found' }, 404)

    let localWorkspaceSubpath: string | undefined
    try {
      localWorkspaceSubpath = resolveThreadCreateLocalSubpath(project, parsed.data)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }

    const thread = repository.createThread({ ...parsed.data, localWorkspaceSubpath })
    if (localWorkspaceSubpath && project.repos[0]) {
      const targetAbs = join(project.repos[0].path, localWorkspaceSubpath)
      ensureLocalThreadWorkspace(paths, thread.id, targetAbs, basename(targetAbs))
    }
    return c.json({ thread }, 201)
  })

  registerThreadLifecycleRoutes(app, { paths, db, repository, turnRunner, broadcast })

  app.patch('/api/threads/:threadId/agent-options', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateThreadAgentOptionsInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const thread = repository.getThreadById(c.req.param('threadId'))
    if (!thread) return c.json({ error: 'Thread not found' }, 404)
    if (isThreadArchived(thread)) return c.json({ error: 'Thread is archived.' }, 409)
    const agent = repository
      .listProjectAgents(thread.projectId)
      .find((item) => item.id === parsed.data.agentId)
    if (!agent) return c.json({ error: 'Agent not found in thread project' }, 404)
    const ok = updateThreadAgentOptionsRow(db, thread, agent, parsed.data)
    const updated = ok
      ? (repository.getThreadWithActivityById(thread.id) ?? repository.getThreadById(thread.id))
      : null
    if (!updated) return c.json({ error: 'Thread not found' }, 404)
    broadcast({ kind: 'thread_updated', thread: updated })
    return c.json({ thread: updated })
  })

  app.post('/api/threads/:threadId/worktrees', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = SetupThreadWorktreeInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    return withGitMutation(`thread:${c.req.param('threadId')}`, async () => {
      const thread = repository.getThreadById(c.req.param('threadId'))
      if (!thread) return c.json({ error: 'Thread not found' }, 404)
      if (isThreadArchived(thread)) return c.json({ error: 'Thread is archived.' }, 409)
      if (thread.localWorkspaceSubpath) {
        return c.json(
          {
            error: 'Threads with a custom local working directory cannot switch to worktree mode.'
          },
          400
        )
      }
      const project = repository.getProjectById(thread.projectId)
      if (!project) return c.json({ error: 'Project not found' }, 404)
      const usage = {
        name: 'worktree_setup_finished',
        source: 'manual',
        repository_count: usageRepositoryCount(parsed.data.repos.length)
      } as const
      if (thread.workspaceMode !== 'worktree' && turnRunner.hasActiveTurnsInThread(thread.id)) {
        broadcast({
          kind: 'usage_event',
          event: { ...usage, outcome: 'failure', failure_kind: 'mode_conflict' }
        })
        return c.json({ error: 'A turn is still running in this thread.' }, 409)
      }
      try {
        const worktrees = await provisionThreadWorktrees(
          paths,
          project,
          thread,
          parsed.data,
          deps.log
        )
        const updated = repository.updateThreadWorktrees(thread.id, 'worktree', worktrees)
        if (!updated) return c.json({ error: 'Thread not found' }, 404)
        broadcast({ kind: 'thread_updated', thread: updated })
        broadcast({ kind: 'usage_event', event: { ...usage, outcome: 'success' } })
        return c.json({ thread: updated })
      } catch (error) {
        broadcast({
          kind: 'usage_event',
          event: { ...usage, outcome: 'failure', failure_kind: 'setup_failed' }
        })
        return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })
  })

  app.delete('/api/threads/:threadId/worktrees', async (c) => {
    return withGitMutation(`thread:${c.req.param('threadId')}`, async () => {
      const thread = repository.getThreadById(c.req.param('threadId'))
      if (!thread) return c.json({ error: 'Thread not found' }, 404)
      if (isThreadArchived(thread)) return c.json({ error: 'Thread is archived.' }, 409)
      const project = repository.getProjectById(thread.projectId)
      if (!project) return c.json({ error: 'Project not found' }, 404)
      if (thread.workspaceMode === 'worktree' && turnRunner.hasActiveTurnsInThread(thread.id)) {
        return c.json({ error: 'A turn is still running in this thread.' }, 409)
      }
      try {
        await removeThreadWorktrees(paths, project, thread, deps.log)
        const updated = repository.updateThreadWorktrees(thread.id, 'local', [])
        if (!updated) return c.json({ error: 'Thread not found' }, 404)
        broadcast({ kind: 'thread_updated', thread: updated })
        return c.json({ thread: updated })
      } catch (error) {
        deps.log?.({
          event: 'worktree_cleanup_issue',
          threadId: thread.id,
          stage: 'cleanup',
          code: diagnosticErrorCode(error)
        })
        return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })
  })

  app.get('/api/threads/:threadId/diff', async (c) => {
    const thread = repository.getThreadById(c.req.param('threadId'))
    if (!thread) return c.json({ error: 'Thread not found' }, 404)
    const project = repository.getProjectById(thread.projectId)
    if (!project) return c.json({ error: 'Project not found' }, 404)
    return c.json(await collectThreadGitDiff(project, thread))
  })

  app.get('/api/threads/:threadId/interactions', (c) => {
    return c.json({ interactions: turnRunner.listThreadInteractions(c.req.param('threadId')) })
  })

  app.post('/api/interactions/:requestId/respond', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = InteractionResponseInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    const requestId = c.req.param('requestId')
    const interactionThreadId = turnRunner.getInteractionThreadId(requestId)
    if (interactionThreadId) {
      const thread = repository.getThreadById(interactionThreadId)
      if (isThreadArchived(thread)) {
        return c.json({ error: 'Thread is archived.' }, 409)
      }
    }
    try {
      await turnRunner.respondToInteraction(requestId, parsed.data)
      return c.json({ ok: true })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404)
    }
  })

  app.get('/api/threads/:threadId/handoffs', (c) => {
    return c.json({ handoffs: turnRunner.listThreadHandoffs(c.req.param('threadId')) })
  })

  app.post('/api/handoffs/:handoffId/approve', (c) => {
    const handoffId = c.req.param('handoffId')
    const handoff = getHandoffById(db, handoffId)
    if (handoff && isThreadArchived(repository.getThreadById(handoff.threadId))) {
      return c.json({ error: 'Thread is archived.' }, 409)
    }
    try {
      const result = turnRunner.approveHandoff(handoffId)
      return c.json(result)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/handoffs/:handoffId/cancel', (c) => {
    const handoffId = c.req.param('handoffId')
    const existing = getHandoffById(db, handoffId)
    if (existing && isThreadArchived(repository.getThreadById(existing.threadId))) {
      return c.json({ error: 'Thread is archived.' }, 409)
    }
    try {
      const handoff = turnRunner.cancelHandoff(handoffId)
      return c.json({ handoff })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  registerThreadAttachmentRoutes(app, { paths, db, repository, turnRunner })

  app.post('/api/threads/:threadId/messages/:messageId/:action{retry|fork}', (c) => {
    const threadId = c.req.param('threadId')
    if (isThreadArchived(repository.getThreadById(threadId))) {
      return c.json({ error: 'Thread is archived.' }, 409)
    }
    try {
      turnRunner.retryResume(threadId, c.req.param('messageId'), c.req.param('action') === 'fork')
      return c.json({ ok: true })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 409)
    }
  })

  app.post('/api/threads/:threadId/messages/:messageId/abort', (c) => {
    return c.json({
      aborted: turnRunner.abortTurn(c.req.param('threadId'), c.req.param('messageId'))
    })
  })

  app.post('/api/threads/:threadId/abort', (c) => {
    const aborted = turnRunner.abortThread(c.req.param('threadId'))
    return c.json({ aborted })
  })

  app.get('/api/threads/:threadId/queue', (c) => {
    return c.json({ queue: turnRunner.listThreadQueue(c.req.param('threadId')) })
  })

  app.post('/api/threads/:threadId/queue/:queueId/steer', async (c) => {
    const threadId = c.req.param('threadId')
    if (isThreadArchived(repository.getThreadById(threadId))) {
      return c.json({ error: 'Thread is archived.' }, 409)
    }
    try {
      const result = await turnRunner.steerQueuedTurn(threadId, c.req.param('queueId'))
      return c.json(result)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404)
    }
  })

  app.delete('/api/threads/:threadId/queue/:queueId', (c) => {
    const threadId = c.req.param('threadId')
    if (isThreadArchived(repository.getThreadById(threadId))) {
      return c.json({ error: 'Thread is archived.' }, 409)
    }
    const removed = turnRunner.removeQueuedTurn(threadId, c.req.param('queueId'))
    if (!removed) return c.json({ error: 'Queued item not found' }, 404)
    return c.json({ ok: true })
  })

  app.get('/api/threads/:threadId/messages', (c) => {
    const cursor = ThreadMessageCursorSchema.optional().safeParse(c.req.query('cursor'))
    if (!cursor.success) return c.json({ error: 'Invalid message cursor' }, 400)
    const page = listThreadMessagePage(db, c.req.param('threadId'), cursor.data)
    return c.json({
      ...page,
      messages: page.messages.map((message) =>
        message.status === 'streaming'
          ? turnRunner.activeMessageSnapshot(message)
          : { ...message, steps: [] }
      )
    })
  })

  app.post('/api/threads/:threadId/messages', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = SendMessageInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    try {
      const threadId = c.req.param('threadId')
      if (isThreadArchived(repository.getThreadById(threadId))) {
        return c.json({ error: 'Thread is archived.' }, 409)
      }
      if (sessionContextService) {
        await sessionContextService.validateAndRecordThreadReferences(threadId, parsed.data.content)
      }
      const outcome = await withGitMutation(`thread:${threadId}`, async () => {
        if (isThreadArchived(repository.getThreadById(threadId))) {
          return { archived: true as const }
        }
        return {
          archived: false as const,
          result: turnRunner.sendUserMessage({ threadId, ...parsed.data })
        }
      })
      if (outcome.archived) {
        return c.json({ error: 'Thread is archived.' }, 409)
      }
      return c.json(outcome.result, 201)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      const status = msg.includes('no longer available on disk') ? 422 : 400
      return c.json({ error: msg }, status)
    }
  })
}
