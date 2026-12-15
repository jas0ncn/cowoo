import { isThreadArchived } from '@cowoo/shared'
import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import {
  getDiscussionById,
  listDiscussionMessages,
  listThreadDiscussions
} from '../coordinator/discussions/discussion-store.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import type { ProjectRepository } from '../db/project-repository.js'

export function registerDiscussionRoutes(
  app: Hono,
  deps: {
    readonly db: DatabaseSync
    readonly repository: ProjectRepository
    readonly turnRunner: ThreadTurnRunner
  }
): void {
  const { db, repository, turnRunner } = deps

  app.get('/api/threads/:threadId/discussions', (c) => {
    const threadId = c.req.param('threadId')
    const thread = repository.getThreadById(threadId)
    if (!thread) return c.json({ error: 'Thread not found' }, 404)
    return c.json({ discussions: listThreadDiscussions(db, threadId) })
  })

  app.get('/api/threads/:threadId/discussions/:discussionId/messages', (c) => {
    const threadId = c.req.param('threadId')
    const discussionId = c.req.param('discussionId')
    const thread = repository.getThreadById(threadId)
    const discussion = getDiscussionById(db, discussionId)
    if (!thread || !discussion || discussion.threadId !== threadId) {
      return c.json({ error: 'Discussion not found' }, 404)
    }
    if (discussion.status === 'closed') {
      return c.json({ messages: [], hasMore: false })
    }
    const before = c.req.query('before')
    const rawLimit = c.req.query('limit')
    const limit = rawLimit ? Number(rawLimit) : undefined
    return c.json(
      listDiscussionMessages(db, discussionId, {
        ...(before ? { before } : {}),
        ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {})
      })
    )
  })

  app.post('/api/threads/:threadId/discussions/:discussionId/approve', (c) => {
    const threadId = c.req.param('threadId')
    const discussionId = c.req.param('discussionId')
    const thread = repository.getThreadById(threadId)
    const existing = getDiscussionById(db, discussionId)
    if (!thread || !existing || existing.threadId !== threadId) {
      return c.json({ error: 'Discussion not found' }, 404)
    }
    if (isThreadArchived(thread)) return c.json({ error: 'Thread is archived.' }, 409)
    const discussion = turnRunner.discussionCoordinator.approveDiscussion(discussionId)
    if (!discussion) return c.json({ error: 'Discussion is not paused.' }, 409)
    return c.json({ discussion })
  })

  app.post('/api/threads/:threadId/discussions/:discussionId/request-close', (c) => {
    const threadId = c.req.param('threadId')
    const discussionId = c.req.param('discussionId')
    const thread = repository.getThreadById(threadId)
    const existing = getDiscussionById(db, discussionId)
    if (!thread || !existing || existing.threadId !== threadId) {
      return c.json({ error: 'Discussion not found' }, 404)
    }
    if (isThreadArchived(thread)) return c.json({ error: 'Thread is archived.' }, 409)
    const discussion = turnRunner.discussionCoordinator.requestClose(discussionId)
    if (!discussion) return c.json({ error: 'Discussion is already closed.' }, 409)
    return c.json({ ok: true, discussion })
  })

  app.post('/api/threads/:threadId/discussions/:discussionId/force-close', (c) => {
    const threadId = c.req.param('threadId')
    const discussionId = c.req.param('discussionId')
    const thread = repository.getThreadById(threadId)
    const existing = getDiscussionById(db, discussionId)
    if (!thread || !existing || existing.threadId !== threadId) {
      return c.json({ error: 'Discussion not found' }, 404)
    }
    if (isThreadArchived(thread)) return c.json({ error: 'Thread is archived.' }, 409)
    const discussion = turnRunner.discussionCoordinator.forceClose(discussionId)
    if (!discussion) return c.json({ error: 'Discussion is already closed.' }, 409)
    return c.json({ discussion })
  })
}
