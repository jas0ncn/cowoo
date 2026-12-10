import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CreateAgentInputSchema } from '@cowoo/shared'
import { createUserMessage, insertMessageRow } from '../messages/thread-message-store.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { openingRequestForTitle } from './thread-title.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('openingRequestForTitle', () => {
  it('synthesizes a summary for attachment-only opening user messages', () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-title-attach-'))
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
      const agent = repo.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: project.id,
          name: 'FE',
          engine: 'claude'
        })
      )
      const thread = repo.createThread({
        projectId: project.id,
        title: 'New Thread',
        workspaceMode: 'local'
      })
      db.db.prepare("UPDATE threads SET title_source = 'pending' WHERE id = ?").run(thread.id)

      const message = createUserMessage(thread.id, agent.id, '', 100, [
        {
          id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.log',
          kind: 'file',
          name: 'crash.log',
          mimeType: 'text/plain',
          size: 12,
          isText: true
        },
        {
          id: '11111111-2222-3333-4444-555555555555.yaml',
          kind: 'file',
          name: 'config.yaml',
          mimeType: 'text/yaml',
          size: 8,
          isText: true
        }
      ])
      insertMessageRow(db.db, message)

      expect(openingRequestForTitle(db.db, thread.id, agent.id)).toBe(
        'Attached files: crash.log, config.yaml'
      )
    } finally {
      db.close()
    }
  })
})
