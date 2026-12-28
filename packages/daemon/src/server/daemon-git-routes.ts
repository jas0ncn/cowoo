import {
  GitChangeSectionSchema,
  GitCommitInputSchema,
  GitDiscardFilesInputSchema,
  GitStageFilesInputSchema,
  isThreadArchived
} from '@cowoo/shared'
import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import {
  collectThreadGitCommitDetail,
  collectThreadGitCommitFileDiff,
  collectThreadGitCommits,
  collectThreadGitRepoActivity
} from '../workspace/thread-git-commits.js'
import {
  collectThreadGitFileDiff,
  collectThreadGitStatus,
  commitThreadGitRepo,
  discardThreadGitFiles,
  stageThreadGitFiles,
  unstageThreadGitFiles
} from '../workspace/thread-git-review.js'
import { withGitMutation } from '../workspace/git-command-runner.js'
import { readJsonBody } from './daemon-route-helpers.js'

export function registerGitRoutes(
  app: Hono,
  deps: { readonly repository: ProjectRepository; readonly db?: DatabaseSync }
): void {
  const { repository, db } = deps

  function resolveContext(threadId: string) {
    const thread = repository.getThreadById(threadId)
    if (!thread) return { error: 'Thread not found' as const }
    const project = repository.getProjectById(thread.projectId)
    if (!project) return { error: 'Project not found' as const }
    return { project, thread }
  }

  app.get('/api/threads/:threadId/git/status', async (c) => {
    const ctx = resolveContext(c.req.param('threadId'))
    if ('error' in ctx) return c.json({ error: ctx.error }, 404)
    return c.json(await collectThreadGitStatus(ctx.project, ctx.thread, db))
  })

  app.get('/api/threads/:threadId/git/commits/summary', async (c) => {
    const ctx = resolveContext(c.req.param('threadId'))
    if ('error' in ctx) return c.json({ error: ctx.error }, 404)
    return c.json(await collectThreadGitRepoActivity(ctx.project, ctx.thread))
  })

  app.get('/api/threads/:threadId/git/commits', async (c) => {
    const ctx = resolveContext(c.req.param('threadId'))
    if ('error' in ctx) return c.json({ error: ctx.error }, 404)
    const repoId = c.req.query('repoId')?.trim()
    if (!repoId) return c.json({ error: 'Valid repoId query parameter is required.' }, 400)
    const rawLimit = c.req.query('limit')
    const limit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined
    try {
      return c.json(
        await collectThreadGitCommits(ctx.project, ctx.thread, {
          repoId,
          cursor: c.req.query('cursor')?.trim() || undefined,
          limit: Number.isFinite(limit) ? limit : undefined,
          q: c.req.query('q') ?? undefined
        })
      )
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/threads/:threadId/git/commits/:sha/files', async (c) => {
    const ctx = resolveContext(c.req.param('threadId'))
    if ('error' in ctx) return c.json({ error: ctx.error }, 404)
    const repoId = c.req.query('repoId')?.trim()
    const sha = c.req.param('sha')?.trim()
    if (!repoId || !sha) {
      return c.json({ error: 'Valid repoId and commit sha are required.' }, 400)
    }
    try {
      return c.json(await collectThreadGitCommitDetail(ctx.project, ctx.thread, { repoId, sha }))
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/threads/:threadId/git/commits/:sha/diff', async (c) => {
    const ctx = resolveContext(c.req.param('threadId'))
    if ('error' in ctx) return c.json({ error: ctx.error }, 404)
    const repoId = c.req.query('repoId')?.trim()
    const sha = c.req.param('sha')?.trim()
    const path = c.req.query('path')?.trim()
    const originalPath = c.req.query('originalPath')?.trim() || undefined
    if (!repoId || !sha || !path) {
      return c.json({ error: 'Valid repoId, sha, and path parameters are required.' }, 400)
    }
    try {
      return c.json(
        await collectThreadGitCommitFileDiff(ctx.project, ctx.thread, {
          repoId,
          sha,
          path,
          originalPath
        })
      )
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/threads/:threadId/git/diff', async (c) => {
    const ctx = resolveContext(c.req.param('threadId'))
    if ('error' in ctx) return c.json({ error: ctx.error }, 404)
    const repoId = c.req.query('repoId')?.trim()
    const path = c.req.query('path')?.trim()
    const sectionParsed = GitChangeSectionSchema.safeParse(c.req.query('section') ?? 'unstaged')
    if (!repoId || !path || !sectionParsed.success) {
      return c.json(
        { error: 'Valid repoId, path, and section query parameters are required.' },
        400
      )
    }
    try {
      return c.json(
        await collectThreadGitFileDiff(
          ctx.project,
          ctx.thread,
          {
            repoId,
            path,
            section: sectionParsed.data
          },
          db
        )
      )
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/threads/:threadId/git/stage', async (c) => {
    return withGitMutation(`thread:${c.req.param('threadId')}`, async () => {
      const ctx = resolveContext(c.req.param('threadId'))
      if ('error' in ctx) return c.json({ error: ctx.error }, 404)
      if (isThreadArchived(ctx.thread)) return c.json({ error: 'Thread is archived.' }, 409)
      const body = await readJsonBody(c)
      if (!body.ok) return body.response
      const parsed = GitStageFilesInputSchema.safeParse(body.data)
      if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
      try {
        return c.json(await stageThreadGitFiles(ctx.project, ctx.thread, parsed.data, db))
      } catch (error) {
        return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })
  })

  app.post('/api/threads/:threadId/git/unstage', async (c) => {
    return withGitMutation(`thread:${c.req.param('threadId')}`, async () => {
      const ctx = resolveContext(c.req.param('threadId'))
      if ('error' in ctx) return c.json({ error: ctx.error }, 404)
      if (isThreadArchived(ctx.thread)) return c.json({ error: 'Thread is archived.' }, 409)
      const body = await readJsonBody(c)
      if (!body.ok) return body.response
      const parsed = GitStageFilesInputSchema.safeParse(body.data)
      if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
      try {
        return c.json(await unstageThreadGitFiles(ctx.project, ctx.thread, parsed.data, db))
      } catch (error) {
        return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })
  })

  app.post('/api/threads/:threadId/git/discard', async (c) => {
    return withGitMutation(`thread:${c.req.param('threadId')}`, async () => {
      const ctx = resolveContext(c.req.param('threadId'))
      if ('error' in ctx) return c.json({ error: ctx.error }, 404)
      if (isThreadArchived(ctx.thread)) return c.json({ error: 'Thread is archived.' }, 409)
      const body = await readJsonBody(c)
      if (!body.ok) return body.response
      const parsed = GitDiscardFilesInputSchema.safeParse(body.data)
      if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
      try {
        return c.json(await discardThreadGitFiles(ctx.project, ctx.thread, parsed.data, db))
      } catch (error) {
        return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })
  })

  app.post('/api/threads/:threadId/git/commit', async (c) => {
    return withGitMutation(`thread:${c.req.param('threadId')}`, async () => {
      const ctx = resolveContext(c.req.param('threadId'))
      if ('error' in ctx) return c.json({ error: ctx.error }, 404)
      if (isThreadArchived(ctx.thread)) return c.json({ error: 'Thread is archived.' }, 409)
      const body = await readJsonBody(c)
      if (!body.ok) return body.response
      const parsed = GitCommitInputSchema.safeParse(body.data)
      if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
      try {
        return c.json(await commitThreadGitRepo(ctx.project, ctx.thread, parsed.data, db))
      } catch (error) {
        return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })
  })
}
