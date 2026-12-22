import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CreateAgentInputSchema } from '@cowoo/shared'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow
} from '../chat/messages/thread-message-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { CowooDatabase } from './cowoo-database.js'
import { prependSessionHistory, recordBranchHistory } from './pi-history.js'
import { ProjectRepository } from './project-repository.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('prependSessionHistory attachments', () => {
  it('includes attachment-only user messages with attached-file hints', () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-pi-attach-'))
    tempDirs.push(root)
    const paths = resolveCowooPaths(join(root, '.cowoo'))
    const db = new CowooDatabase(':memory:')
    try {
      const repo = new ProjectRepository(db.db, paths)
      const project = repo.createProject({
        name: 'Demo',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const pi = repo.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: project.id,
          name: 'Pi',
          engine: 'pi'
        })
      )
      const thread = repo.createThread({ projectId: project.id, workspaceMode: 'local' })
      const user = createUserMessage(thread.id, pi.id, '', 100, [
        {
          id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.log',
          kind: 'file',
          name: 'crash.log',
          mimeType: 'text/plain',
          size: 4,
          isText: true
        },
        {
          id: 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee',
          kind: 'folder',
          name: 'logs',
          path: '/Users/alice/Downloads/logs',
          entryCount: 3
        }
      ])
      const agent = {
        ...createStreamingAgentMessage(thread.id, pi.id, 101),
        status: 'done' as const,
        turnAnchor: false,
        content: 'got it'
      }
      insertMessageRow(db.db, user)
      insertMessageRow(db.db, agent)
      recordBranchHistory(db.db, thread.id, agent.id)

      const prompt = prependSessionHistory(db.db, thread.id, pi.id, 'follow up')
      expect(prompt).toContain(
        '[Attachments: crash.log (aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.log), logs/ (/Users/alice/Downloads/logs)]'
      )
      expect(prompt).toContain('got it')
      expect(prompt.endsWith('follow up')).toBe(true)
    } finally {
      db.close()
    }
  })
})
