import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { afterEach, describe, expect, it } from 'vitest'
import { CreateAgentInputSchema } from '@cowoo/shared'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { createUserMessage, insertMessageRow } from '../chat/messages/thread-message-store.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { saveThreadAttachment } from '../workspace/thread-attachments.js'
import { registerThreadRoutes } from './daemon-thread-routes.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-attach-routes-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const database = new CowooDatabase(':memory:')
  const repository = new ProjectRepository(database.db, paths)
  const project = repository.createProject({
    name: 'Demo',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const agent = repository.createAgent(
    CreateAgentInputSchema.parse({
      scope: 'project',
      projectId: project.id,
      name: 'FE',
      engine: 'claude'
    })
  )
  const thread = repository.createThread({
    projectId: project.id,
    workspaceMode: 'local'
  })
  const queue: Array<{
    id: string
    threadId: string
    targetAgentId: string
    content: string
    attachments?: Array<{ id: string }>
    createdAt: number
  }> = []
  const turnRunner = {
    listThreadQueue: (threadId: string) => queue.filter((item) => item.threadId === threadId),
    approveHandoff: () => {
      throw new Error('unused')
    },
    cancelHandoff: () => {
      throw new Error('unused')
    },
    abortTurn: () => false,
    abortThread: () => false,
    removeQueuedTurn: () => false,
    steerQueuedTurn: async () => ({ steered: false }),
    sendUserMessage: () => {
      throw new Error('unused')
    },
    retryResume: () => undefined,
    respondToInteraction: async () => undefined,
    listThreadMessages: () => [],
    listThreadHandoffs: () => [],
    listThreadInteractions: () => []
  } as unknown as ThreadTurnRunner

  const app = new Hono()
  registerThreadRoutes(app, {
    paths,
    db: database.db,
    repository,
    turnRunner,
    broadcast: () => undefined
  })

  return { app, database, repository, paths, thread, agent, queue }
}

describe('thread attachment HTTP routes', () => {
  it('uploads text files, serves secure headers, and supports meta + orphan delete', async () => {
    const { app, database, paths, thread, agent, queue } = setup()
    try {
      const body = new TextEncoder().encode('hello log')
      const post = await app.request(
        `/api/threads/${thread.id}/attachments?name=crash.log&sourceHint=tmp`,
        {
          method: 'POST',
          headers: {
            'content-type': 'text/plain',
            'content-length': String(body.byteLength)
          },
          body
        }
      )
      expect(post.status).toBe(201)
      const created = (await post.json()) as {
        attachment: { id: string; kind: string; isText?: boolean; sourceHint?: string }
      }
      expect(created.attachment.kind).toBe('file')
      expect(created.attachment.isText).toBe(true)
      expect(created.attachment.sourceHint).toBe('tmp')

      const get = await app.request(
        `/api/threads/${thread.id}/attachments/${created.attachment.id}`
      )
      expect(get.status).toBe(200)
      expect(get.headers.get('x-content-type-options')).toBe('nosniff')
      expect(get.headers.get('content-security-policy')).toContain('sandbox')
      expect(get.headers.get('content-disposition')).toBe('attachment')

      const meta = await app.request(
        `/api/threads/${thread.id}/attachments/${created.attachment.id}/meta`
      )
      expect(meta.status).toBe(200)
      await expect(meta.json()).resolves.toMatchObject({
        id: created.attachment.id,
        size: body.byteLength
      })

      const del = await app.request(
        `/api/threads/${thread.id}/attachments/${created.attachment.id}`,
        { method: 'DELETE' }
      )
      expect(del.status).toBe(200)

      const missingMeta = await app.request(
        `/api/threads/${thread.id}/attachments/${created.attachment.id}/meta`
      )
      expect(missingMeta.status).toBe(404)

      const image = await saveThreadAttachment(paths, thread.id, {
        name: 'a.png',
        mimeType: 'image/png',
        bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47])
      })
      insertMessageRow(
        database.db,
        createUserMessage(thread.id, agent.id, 'with image', Date.now(), [image])
      )
      const blocked = await app.request(`/api/threads/${thread.id}/attachments/${image.id}`, {
        method: 'DELETE'
      })
      expect(blocked.status).toBe(409)

      const queued = await saveThreadAttachment(paths, thread.id, {
        name: 'q.txt',
        mimeType: 'text/plain',
        bytes: new TextEncoder().encode('queued')
      })
      queue.push({
        id: 'queue-1',
        threadId: thread.id,
        targetAgentId: agent.id,
        content: '',
        attachments: [{ id: queued.id }],
        createdAt: Date.now()
      })
      const blockedQueue = await app.request(`/api/threads/${thread.id}/attachments/${queued.id}`, {
        method: 'DELETE'
      })
      expect(blockedQueue.status).toBe(409)
    } finally {
      database.close()
    }
  })

  it('supports HEAD and Range streaming for PDF attachments and rejects unknown threads', async () => {
    const { app, database, paths, thread } = setup()
    try {
      const pdfBytes = new TextEncoder().encode('%PDF-1.4\nhello world\n%%EOF\n')
      const saved = await saveThreadAttachment(paths, thread.id, {
        name: 'spec.pdf',
        mimeType: 'application/pdf',
        bytes: pdfBytes
      })
      const unknownThread = await app.request(
        `/api/threads/nonexistent-thread/attachments/${saved.id}`
      )
      expect(unknownThread.status).toBe(404)

      const head = await app.request(`/api/threads/${thread.id}/attachments/${saved.id}`, {
        method: 'HEAD'
      })
      expect(head.status).toBe(200)
      expect(head.headers.get('accept-ranges')).toBe('bytes')
      expect(head.headers.get('content-length')).toBe(String(pdfBytes.byteLength))
      expect(head.headers.get('content-disposition')).toBe('attachment')
      expect(await head.text()).toBe('')

      const partial = await app.request(`/api/threads/${thread.id}/attachments/${saved.id}`, {
        headers: { Range: 'bytes=0-7' }
      })
      expect(partial.status).toBe(206)
      expect(partial.headers.get('content-range')).toBe(`bytes 0-7/${pdfBytes.byteLength}`)
      expect(partial.headers.get('x-content-type-options')).toBe('nosniff')
      expect(partial.headers.get('content-security-policy')).toContain('sandbox')
      expect(await partial.text()).toBe('%PDF-1.4')
    } finally {
      database.close()
    }
  })

  it('rejects oversized Content-Length before buffering', async () => {
    const { app, database, thread } = setup()
    try {
      const res = await app.request(`/api/threads/${thread.id}/attachments?name=huge.bin`, {
        method: 'POST',
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(21 * 1024 * 1024)
        },
        body: new Uint8Array([1])
      })
      expect(res.status).toBe(413)
    } finally {
      database.close()
    }
  })
})
