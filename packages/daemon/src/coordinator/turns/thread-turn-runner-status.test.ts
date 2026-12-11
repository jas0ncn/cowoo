import { ClaudeSdkAdapter } from '@cowoo/agent-engine'
import type { DaemonWsEvent } from '@cowoo/shared'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createStreamingAgentMessage,
  insertMessageRow
} from '../../chat/messages/thread-message-store.js'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { writeDaemonRuntimeFile } from '../../server/daemon-runtime-file.js'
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

  it('settles running thread status back to idle on shutdown without starting queued turns', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-turn-runner-stop-'))
    tempDirs.push(home)
    writeFileSync(
      join(home, 'engine-settings.json'),
      JSON.stringify({ claude: { executableOverride: process.execPath } })
    )
    const enteredTurn = Promise.withResolvers<void>()
    let runCount = 0
    vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* (input) {
      runCount += 1
      enteredTurn.resolve()
      await new Promise<void>((resolve) => {
        if (input.abortSignal.aborted) {
          resolve()
          return
        }
        input.abortSignal.addEventListener('abort', () => resolve(), { once: true })
      })
      yield { type: 'message_delta', text: 'Partial' }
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
      const { manager, thread: directThread } = repository.createProjectWithManager({
        name: 'ShutdownSettle',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })

      runner.sendUserMessage({
        threadId: directThread.id,
        content: 'First turn',
        targetAgentId: manager.id
      })
      await enteredTurn.promise
      runner.sendUserMessage({
        threadId: directThread.id,
        content: 'Queued follow-up',
        targetAgentId: manager.id
      })
      expect(repository.getThreadById(directThread.id)?.status).toBe('running')

      await runner.stop()

      expect(repository.getThreadById(directThread.id)?.status).toBe('idle')
      expect(runCount).toBe(1)
      expect(
        events.filter((e) => e.kind === 'thread_status_changed' && e.threadId === directThread.id)
      ).toMatchObject([{ status: 'running' }, { status: 'idle' }])
    } finally {
      cowooDb.close()
    }
  })

  it('still settles thread status to idle when a post-turn broadcast or distillation hook throws', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-turn-runner-hook-err-'))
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
    const runner = new ThreadTurnRunner({
      db: cowooDb.db,
      paths,
      repository,
      memoryStore,
      engineSettingsStore,
      distillationCoordinator: {
        touchThreadActivity() {
          // no-op
        },
        recordTurnSignals() {
          throw new Error('distillation hook failed')
        }
      } as never,
      getDaemonUrl: () => 'http://127.0.0.1:0',
      daemonToken: 'test-token-12345678',
      broadcast: (event) => {
        if (event.kind === 'message_updated') throw new Error('broadcast failed')
      }
    })

    try {
      const { manager, thread: directThread } = repository.createProjectWithManager({
        name: 'HookError',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })

      runner.sendUserMessage({
        threadId: directThread.id,
        content: 'Hello',
        targetAgentId: manager.id
      })

      await vi.waitFor(() => {
        expect(repository.getThreadById(directThread.id)?.status).toBe('idle')
      })
    } finally {
      await runner.stop()
      cowooDb.close()
    }
  })

  it('reconciles stale running threads without clearing threads that still have a streaming message', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-turn-runner-reconcile-'))
    tempDirs.push(home)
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
        thread: staleDirect
      } = repository.createProjectWithManager({
        name: 'StaleRunning',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const externalStreaming = repository.createThread({
        projectId: project.id,
        title: 'External Running'
      })
      repository.updateThreadStatus(staleDirect.id, 'running')
      repository.updateThreadStatus(externalStreaming.id, 'running')
      insertMessageRow(cowooDb.db, createStreamingAgentMessage(externalStreaming.id, manager.id, 1))

      runner.reconcileStaleRunningThreads()

      expect(repository.getThreadById(staleDirect.id)?.status).toBe('idle')
      expect(repository.getThreadById(externalStreaming.id)?.status).toBe('running')
      expect(events).toContainEqual({
        kind: 'thread_status_changed',
        threadId: staleDirect.id,
        status: 'idle',
        projectId: project.id,
        directAgentId: manager.id
      })
    } finally {
      await runner.stop()
      cowooDb.close()
    }
  })

  it('preserves a live sibling daemon streaming turn on startup while healing stale running threads', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-turn-runner-sibling-'))
    tempDirs.push(home)
    writeDaemonRuntimeFile(join(home, 'daemon.json'), {
      pid: process.ppid,
      host: '127.0.0.1',
      port: 54321,
      token: 'sibling-token-12345678',
      startedAt: Date.now()
    })
    const paths = {
      ...resolveCowooPaths(home),
      daemonRuntimeFile: join(home, 'daemon-dev.json')
    }
    const cowooDb = new CowooDatabase(':memory:')
    const memoryStore = new AgentMemoryStore(paths)
    const engineSettingsStore = new EngineSettingsStore(paths)
    const repository = new ProjectRepository(cowooDb.db, paths, memoryStore, engineSettingsStore)
    const {
      project,
      manager,
      thread: staleDirect
    } = repository.createProjectWithManager({
      name: 'SiblingCoexist',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    const liveTask = repository.createThread({ projectId: project.id, title: 'Live Task' })
    repository.updateThreadStatus(staleDirect.id, 'running')
    repository.updateThreadStatus(liveTask.id, 'running')
    const liveMsg = createStreamingAgentMessage(liveTask.id, manager.id, 1)
    insertMessageRow(cowooDb.db, liveMsg)

    const runner = new ThreadTurnRunner({
      db: cowooDb.db,
      paths,
      repository,
      memoryStore,
      engineSettingsStore,
      getDaemonUrl: () => 'http://127.0.0.1:0',
      daemonToken: 'dev-token-12345678',
      broadcast: () => undefined
    })

    try {
      expect(repository.getThreadById(staleDirect.id)?.status).toBe('idle')
      expect(repository.getThreadById(liveTask.id)?.status).toBe('running')
      const row = cowooDb.db
        .prepare('SELECT status FROM messages WHERE id = ?')
        .get(liveMsg.id) as { status: string }
      expect(row.status).toBe('streaming')
    } finally {
      await runner.stop()
      cowooDb.close()
    }
  })
})
