import { ClaudeSdkAdapter } from '@cowoo/agent-engine'
import type { DaemonWsEvent } from '@cowoo/shared'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { EngineSettingsStore } from '../../settings/engine-settings-store.js'
import { ThreadTurnRunner } from './thread-turn-runner.js'

const tempDirs: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('ThreadTurnRunner thread_status_changed routing metadata', () => {
  it('attaches projectId and directAgentId for direct threads and omits directAgentId for task threads', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-turn-runner-status-'))
    tempDirs.push(home)
    writeFileSync(
      join(home, 'engine-settings.json'),
      JSON.stringify({ claude: { executableOverride: process.execPath } })
    )
    vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* () {
      yield { type: 'message_delta', text: 'Done' }
    })

    const paths = resolveCowooPaths(home)
    const cowooDb = new CowooDatabase(':memory:')
    const memoryStore = new AgentMemoryStore(paths)
    const engineSettingsStore = new EngineSettingsStore(paths)
    const repository = new ProjectRepository(cowooDb.db, paths, memoryStore, engineSettingsStore)
    const events: DaemonWsEvent[] = []
    const runner = new ThreadTurnRunner({
      db: cowooDb.db,
      paths,
      repository,
      memoryStore,
      engineSettingsStore,
      getDaemonUrl: () => 'http://127.0.0.1:0',
      daemonToken: 'test-token-12345678',
      broadcast: (event) => events.push(event)
    })

    try {
      const {
        project,
        manager,
        thread: directThread
      } = repository.createProjectWithManager({
        name: 'StatusMeta',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const taskThread = repository.createThread({ projectId: project.id, title: 'Task' })

      runner.sendUserMessage({
        threadId: directThread.id,
        content: 'Hello DM',
        targetAgentId: manager.id
      })
      await vi.waitFor(() => {
        const directStatuses = events.filter(
          (e) => e.kind === 'thread_status_changed' && e.threadId === directThread.id
        )
        expect(directStatuses).toHaveLength(2)
      })
      const directStatuses = events.filter(
        (e) => e.kind === 'thread_status_changed' && e.threadId === directThread.id
      )
      expect(directStatuses).toEqual([
        {
          kind: 'thread_status_changed',
          threadId: directThread.id,
          status: 'running',
          projectId: project.id,
          directAgentId: manager.id
        },
        {
          kind: 'thread_status_changed',
          threadId: directThread.id,
          status: 'idle',
          projectId: project.id,
          directAgentId: manager.id
        }
      ])

      runner.sendUserMessage({
        threadId: taskThread.id,
        content: `<mention>@${manager.name}<mention> Hello Task`,
        targetAgentId: manager.id
      })
      await vi.waitFor(() => {
        const taskStatuses = events.filter(
          (e) => e.kind === 'thread_status_changed' && e.threadId === taskThread.id
        )
        expect(taskStatuses).toHaveLength(2)
      })
      const taskStatuses = events.filter(
        (e) => e.kind === 'thread_status_changed' && e.threadId === taskThread.id
      )
      expect(taskStatuses).toEqual([
        {
          kind: 'thread_status_changed',
          threadId: taskThread.id,
          status: 'running',
          projectId: project.id
        },
        {
          kind: 'thread_status_changed',
          threadId: taskThread.id,
          status: 'idle',
          projectId: project.id
        }
      ])
    } finally {
      await runner.stop()
      cowooDb.close()
    }
  })
})
