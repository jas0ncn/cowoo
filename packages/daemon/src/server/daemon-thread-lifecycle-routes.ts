import {
  BranchThreadInputSchema,
  isThreadArchived,
  UnarchiveThreadInputSchema,
  UpdateThreadAgentOptionsInputSchema,
  UpdateThreadInputSchema,
  type DaemonWsEvent
} from '@cowoo/shared'
import { rm } from 'node:fs/promises'
import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import type { DistillationCoordinator } from '../agents/distillation-coordinator.js'
import { updateThreadAgentOptionsRow } from '../chat/threads/thread-agent-options-store.js'
import type { ConnectorManager } from '../connectors/connector-manager.js'
import type { ProjectRepository } from '../db/project-repository.js'
import { withTransaction } from '../db/row-mappers.js'
import { getThreadBusyReason } from '../chat/threads/thread-lifecycle-guard.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { threadAttachmentsDir, type CowooPaths } from '../paths/cowoo-paths.js'
import { withGitMutation } from '../workspace/git-command-runner.js'
import { removeLocalThreadWorkspace } from '../workspace/thread-local-workspace.js'
import { readJsonBody, readOptionalJsonBody } from './daemon-route-helpers.js'

export function registerThreadLifecycleRoutes(
  app: Hono,
  deps: {
    readonly paths: CowooPaths
    readonly db: DatabaseSync
    readonly repository: ProjectRepository
    readonly turnRunner: ThreadTurnRunner
    readonly connectorManager?: ConnectorManager
    readonly distillationCoordinator?: DistillationCoordinator
    readonly broadcast: (event: DaemonWsEvent) => void
  }
): void {
  const { paths, db, repository, turnRunner, broadcast } = deps

  app.patch('/api/threads/:threadId', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateThreadInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    const threadId = c.req.param('threadId')
    const existing = repository.getThreadById(threadId)
    if (!existing) {
      return c.json({ error: 'Thread not found' }, 404)
    }
    if (isThreadArchived(existing)) {
      return c.json({ error: 'Thread is archived.' }, 409)
    }
    const updated = repository.updateThread(threadId, parsed.data)
    if (!updated) {
      return c.json({ error: 'Thread not found' }, 404)
    }
    broadcast({ kind: 'thread_updated', thread: updated })
    if (parsed.data.title !== undefined) {
      void deps.connectorManager?.onThreadRenamed(updated.id, updated.title)
    }
    return c.json({ thread: updated })
  })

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

  app.post('/api/threads/:threadId/archive', (c) =>
    withGitMutation(`thread:${c.req.param('threadId')}`, async () => {
      const threadId = c.req.param('threadId')
      turnRunner.reconcileStaleRunningThreads?.([threadId])
      const outcome = withTransaction(db, () => {
        const thread = repository.getThreadById(threadId)
        if (!thread) return { kind: 'not_found' as const }
        if (thread.directAgentId) return { kind: 'direct_chat' as const }
        if (isThreadArchived(thread)) {
          return {
            kind: 'ok' as const,
            thread: repository.getThreadWithActivityById(threadId) ?? thread,
            previousPinned: false,
            changed: false
          }
        }
        const busyReason = getThreadBusyReason(db, turnRunner, thread)
        if (busyReason) return { kind: 'busy' as const, reason: busyReason }
        const archived = repository.archiveTaskThread(threadId)
        if ('error' in archived) return { kind: archived.error }
        return { kind: 'ok' as const, ...archived, changed: true }
      })

      if (outcome.kind === 'not_found') {
        return c.json({ error: 'Thread not found' }, 404)
      }
      if (outcome.kind === 'direct_chat') {
        return c.json({ error: 'Direct chat threads cannot be archived.' }, 400)
      }
      if (outcome.kind === 'busy') {
        return c.json(
          { error: 'Thread is currently busy and cannot be archived.', reason: outcome.reason },
          409
        )
      }
      if (outcome.changed) {
        await turnRunner.closeIdleSessions?.({ threadId })
        broadcast({ kind: 'thread_updated', thread: outcome.thread })
        void deps.distillationCoordinator?.onThreadArchived(outcome.thread.id)
      }
      return c.json({ thread: outcome.thread, previousPinned: outcome.previousPinned })
    })
  )

  app.post('/api/threads/:threadId/unarchive', async (c) => {
    const body = await readOptionalJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UnarchiveThreadInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    const threadId = c.req.param('threadId')
    return withGitMutation(`thread:${threadId}`, async () => {
      const outcome = withTransaction(db, () => {
        const thread = repository.getThreadById(threadId)
        if (!thread) return { kind: 'not_found' as const }
        if (thread.directAgentId) return { kind: 'direct_chat' as const }
        const wasArchived = isThreadArchived(thread)
        const restored = repository.unarchiveTaskThread(threadId, parsed.data.restorePinned)
        if ('error' in restored) return { kind: restored.error }
        return { kind: 'ok' as const, thread: restored.thread, changed: wasArchived }
      })

      if (outcome.kind === 'not_found') {
        return c.json({ error: 'Thread not found' }, 404)
      }
      if (outcome.kind === 'direct_chat') {
        return c.json({ error: 'Direct chat threads cannot be unarchived.' }, 400)
      }
      if (outcome.changed) {
        broadcast({ kind: 'thread_updated', thread: outcome.thread })
      }
      return c.json({ thread: outcome.thread })
    })
  })

  app.delete('/api/threads/:threadId', (c) =>
    withGitMutation(`thread:${c.req.param('threadId')}`, async () => {
      const threadId = c.req.param('threadId')
      turnRunner.reconcileStaleRunningThreads?.([threadId])
      const thread = repository.getThreadById(threadId)
      if (!thread || thread.directAgentId) return c.json({ error: 'Task thread not found' }, 404)
      const busyReason = getThreadBusyReason(db, turnRunner, thread)
      if (busyReason) {
        return c.json(
          { error: 'Thread is currently busy and cannot be deleted.', reason: busyReason },
          409
        )
      }
      const deleteSnapshot = deps.connectorManager?.captureThreadDeletionSnapshot(thread.id) ?? null
      if (!repository.deleteTaskThread(thread.id))
        return c.json({ error: 'Thread is currently busy and cannot be deleted.' }, 409)
      await turnRunner.closeIdleSessions?.({ threadId })
      if (deleteSnapshot && deps.connectorManager) {
        void deps.connectorManager.finalizeThreadDeleted(deleteSnapshot).catch(() => undefined)
      }
      if (thread.localWorkspaceSubpath) {
        removeLocalThreadWorkspace(paths, thread.id)
      }
      void rm(threadAttachmentsDir(paths, thread.id), { recursive: true, force: true }).catch(
        () => undefined
      )
      broadcast({ kind: 'thread_deleted', projectId: thread.projectId, threadId: thread.id })
      return c.json({ ok: true })
    })
  )
}
