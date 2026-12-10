import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEngineAdapters } from '@cowoo/agent-engine'
import { CreateAgentInputSchema } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { AutomationScheduler } from './automation-scheduler.js'
import { AutomationStore } from './automation-store.js'

it('ends unattended Pi runs requiring a tool approval with human_input_required', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-pi-automation-'))
  const paths = resolveCowooPaths(root)
  const database = new CowooDatabase(':memory:')
  const repository = new ProjectRepository(database.db, paths)
  const store = new AutomationStore(database.db, repository)
  const adapters = createEngineAdapters()
  const log = vi.fn()
  const scheduler = new AutomationScheduler({
    store,
    adapters,
    paths,
    memoryStore: new AgentMemoryStore(paths),
    broadcast: vi.fn(),
    log
  })

  try {
    const project = repository.createProject({
      name: 'Demo',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    const agent = repository.createAgent(
      CreateAgentInputSchema.parse({
        name: 'Pi',
        scope: 'project',
        projectId: project.id,
        engine: 'pi'
      })
    )
    const automation = store.create({
      name: 'Daily',
      prompt: 'Run tool',
      schedule: '0 12 * * *',
      agentId: agent.id,
      projectId: project.id
    })
    const run = vi.spyOn(adapters['pi-rpc'], 'runTurn').mockImplementation(async function* () {
      yield { type: 'permission_request', action: 'write', detail: {}, requestId: 'pi-request' }
      throw new Error('Unattended tool continued after requesting approval')
    })

    scheduler.runNow(automation.id)
    await vi.waitFor(() => expect(store.listRuns(automation.id)[0]?.status).toBe('error'))
    expect(run.mock.calls[0]?.[0].permissionMode).toBe('ask')
    expect(run.mock.calls[0]?.[0].signal.aborted).toBe(true)
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ failureKind: 'human_input_required' })
    )
  } finally {
    await scheduler.stop()
    database.close()
    rmSync(root, { recursive: true, force: true })
  }
})
