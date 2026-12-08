import {
  BranchThreadInputSchema,
  diagnosticErrorCode,
  CreateThreadInputSchema,
  InteractionResponseInputSchema,
  SendMessageInputSchema,
  SetupThreadWorktreeInputSchema,
  ThreadMessageCursorSchema,
  UpdateThreadInputSchema,
  usageRepositoryCount,
  type DaemonWsEvent
} from '@cowoo/shared'
import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import { listThreadMessagePage } from '../orchestrator/thread-message-store.js'
import type { ThreadTurnRunner } from '../orchestrator/thread-turn-runner.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { SessionContextService } from '../sessions/session-context-loader.js'
import { withGitMutation } from '../workspace/git-command-runner.js'
import { collectThreadGitDiff } from '../workspace/thread-git-diff.js'
import {
  readThreadImageAttachment,
  saveThreadImageAttachment
} from '../workspace/thread-image-attachments.js'
import { basename, join } from 'node:path'
import {
  ensureLocalThreadWorkspace,
  removeLocalThreadWorkspace,
  resolveThreadCreateLocalSubpath
} from '../workspace/thread-local-workspace.js'
import {
  provisionThreadWorktrees,
  removeThreadWorktrees
} from '../workspace/thread-worktree-manager.js'
import type { DaemonLogWriter } from './daemon-log.js'
import { readJsonBody } from './daemon-route-helpers.js'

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

  app.patch('/api/threads/:threadId', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateThreadInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    const updated = repository.updateThread(c.req.param('threadId'), parsed.data)
    if (!updated) {
      return c.json({ error: 'Thread not found' }, 404)
    }
    broadcast({ kind: 'thread_updated', thread: updated })
    return c.json({ thread: updated })
  })

  app.delete('/api/threads/:threadId', (c) =>
    withGitMutation(`thread:${c.req.param('threadId')}`, async () => {
      const thread = repository.getThreadById(c.req.param('threadId'))
      if (!thread || thread.directAgentId) return c.json({ error: 'Task thread not found' }, 404)
      if (!repository.deleteTaskThread(thread.id))
        return c.json({ error: 'A turn is still running in this thread.' }, 409)
      if (thread.localWorkspaceSubpath) {
        removeLocalThreadWorkspace(paths, thread.id)
      }
      broadcast({ kind: 'thread_deleted', projectId: thread.projectId, threadId: thread.id })
      return c.json({ ok: true })
    })
  )

  app.post('/api/threads/:threadId/branch', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = BranchThreadInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const thread = await repository.branchThread(
      c.req.param('threadId'),
      parsed.data.sourceMessageId
    )
    if (!thread) return c.json({ error: 'Thread or message not found' }, 404)
    broadcast({ kind: 'thread_updated', thread })
    return c.json({ thread }, 201)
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
    try {
      await turnRunner.respondToInteraction(c.req.param('requestId'), parsed.data)
      return c.json({ ok: true })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404)
    }
  })

  app.get('/api/threads/:threadId/handoffs', (c) => {
    return c.json({ handoffs: turnRunner.listThreadHandoffs(c.req.param('threadId')) })
  })

  app.post('/api/handoffs/:handoffId/approve', (c) => {
    try {
      const result = turnRunner.approveHandoff(c.req.param('handoffId'))
      return c.json(result)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/handoffs/:handoffId/cancel', (c) => {
    try {
      const handoff = turnRunner.cancelHandoff(c.req.param('handoffId'))
      return c.json({ handoff })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/threads/:threadId/attachments', async (c) => {
    const threadId = c.req.param('threadId')
    if (!repository.getThreadById(threadId)) {
      return c.json({ error: 'Thread not found' }, 404)
    }
    const contentType = c.req.header('content-type') ?? ''
    const name = c.req.query('name')
    try {
      const bytes = new Uint8Array(await c.req.arrayBuffer())
      const attachment = await saveThreadImageAttachment(paths, threadId, {
        name,
        mimeType: contentType,
        bytes
      })
      return c.json({ attachment }, 201)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/threads/:threadId/attachments/:attachmentId', async (c) => {
    const threadId = c.req.param('threadId')
    const attachmentId = c.req.param('attachmentId')
    try {
      const { bytes, mimeType } = await readThreadImageAttachment(paths, threadId, attachmentId)
      return c.body(new Uint8Array(bytes), 200, {
        'Content-Type': mimeType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=31536000, immutable'
      })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return c.json({ error: 'Image not found' }, 404)
      }
      return c.json({ error: error instanceof Error ? error.message : 'Image unavailable' }, 400)
    }
  })

  app.post('/api/threads/:threadId/messages/:messageId/:action{retry|fork}', (c) => {
    try {
      turnRunner.retryResume(
        c.req.param('threadId'),
        c.req.param('messageId'),
        c.req.param('action') === 'fork'
      )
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
    try {
      const result = await turnRunner.steerQueuedTurn(
        c.req.param('threadId'),
        c.req.param('queueId')
      )
      return c.json(result)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404)
    }
  })

  app.delete('/api/threads/:threadId/queue/:queueId', (c) => {
    const removed = turnRunner.removeQueuedTurn(c.req.param('threadId'), c.req.param('queueId'))
    if (!removed) return c.json({ error: 'Queued item not found' }, 404)
    return c.json({ ok: true })
  })

  app.get('/api/threads/:threadId/messages', (c) => {
    const cursor = ThreadMessageCursorSchema.optional().safeParse(c.req.query('cursor'))
    if (!cursor.success) return c.json({ error: 'Invalid message cursor' }, 400)
    return c.json(listThreadMessagePage(db, c.req.param('threadId'), cursor.data))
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
      if (sessionContextService) {
        await sessionContextService.validateAndRecordThreadReferences(threadId, parsed.data.content)
      }
      const result = await withGitMutation(`thread:${threadId}`, async () =>
        turnRunner.sendUserMessage({ threadId, ...parsed.data })
      )
      return c.json(result, 201)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      const status = msg.includes('no longer available on disk') ? 422 : 400
      return c.json({ error: msg }, status)
    }
  })
}
