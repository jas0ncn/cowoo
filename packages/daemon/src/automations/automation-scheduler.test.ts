import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { CreateAgentInputSchema, type SendMessageInput } from '@cowoo/shared'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { AutomationScheduler } from './automation-scheduler.js'
import { AutomationStore } from './automation-store.js'

it('dispatches a due automation into a fresh thread and records the run', async () => {
  const testDirectory = mkdtempSync(join(tmpdir(), 'cowoo-automation-scheduler-'))
  const paths = resolveCowooPaths(testDirectory)
  const database = new CowooDatabase(':memory:')
  try {
    const repository = new ProjectRepository(database.db, paths)
    const project = repository.createProject({
      name: 'Demo',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    const agent = repository.createAgent(
      CreateAgentInputSchema.parse({
        name: 'Ops',
        scope: 'project',
        projectId: project.id,
        engine: 'codex'
      })
    )
    const store = new AutomationStore(database.db, repository)
    const sendUserMessage = vi.fn((input: SendMessageInput & { threadId: string }) => {
      database.db
        .prepare(
          "INSERT INTO messages (id, thread_id, sender_type, content, status, created_at) VALUES ('agent-message', ?, 'agent', 'All clear', 'done', 1)"
        )
        .run(input.threadId)
      return {
        userMessage: null,
        agentMessage: { id: 'agent-message', status: 'done', content: 'All clear' },
        agentMessages: [],
        queuedItems: []
      }
    })
    const scheduler = new AutomationScheduler({
      store,
      repository,
      turnRunner: {
        sendUserMessage,
        hasPendingTurn: () => false
      } as never,
      db: database.db,
      broadcast: () => {}
    })
    const automation = store.create({
      name: 'Daily check',
      prompt: 'Check the build',
      projectId: project.id,
      agentId: agent.id,
      schedule: '0 9 * * *',
      runContext: 'new_thread'
    })

    scheduler.tick(Date.now() + 24 * 60 * 60_000)
    await vi.waitFor(() => expect(store.listRuns(automation.id)[0]?.status).toBe('done'))
    const run = store.listRuns(automation.id)[0]!
    expect(run.output).toBe('All clear')
    expect(run.threadId).toBeTruthy()
    expect(repository.getThreadById(run.threadId!)?.title).toContain('Daily check')
    expect(sendUserMessage.mock.calls[0]?.[0]).toMatchObject({
      targetAgentId: agent.id,
      forceTargetAgentId: true
    })
  } finally {
    database.close()
    rmSync(testDirectory, { recursive: true, force: true })
  }
})
