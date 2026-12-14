import { ClaudeSdkAdapter, type AgentTurnInput } from '@cowoo/agent-engine'
import { CHIEF_THREAD_ID } from '@cowoo/shared'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  createStreamingAgentMessage,
  insertMessageRow,
  listThreadMessagesFromDb
} from '../chat/messages/thread-message-store.js'
import { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ChiefSessionService } from './chief-session.js'

const broadcast = () => undefined

it('recovers queued work, deduplicates reports, and drops a revoked source', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-chief-reports-'))
  vi.stubEnv('COWOO_DAEMON_RUNTIME_FILE', join(root, 'daemon.json'))
  const paths = resolveCowooPaths(root)
  const database = new CowooDatabase(paths.dbFile)
  const db = database.db
  const memoryStore = new AgentMemoryStore(paths)
  const repository = new ProjectRepository(db, paths, memoryStore)
  const inputs: AgentTurnInput[] = []
  let chief: ChiefSessionService
  const newRunner = () =>
    new ThreadTurnRunner({
      db,
      paths,
      repository,
      memoryStore,
      broadcast,
      getDaemonUrl: () => 'http://127.0.0.1:0',
      daemonToken: 'test-token',
      turnMcpCredentials: new TurnMcpCredentials(),
      onChiefTurnFinished: (id) => chief.turnFinished(id)
    })
  const newChief = (runner: ThreadTurnRunner) =>
    new ChiefSessionService(db, paths, runner, broadcast, () => ({
      engine: 'claude',
      model: null,
      permissionMode: 'ask',
      reasoning: null
    }))
  let runner = newRunner()
  chief = newChief(runner)
  vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* (input) {
    inputs.push(input)
    if (inputs.length === 1) {
      if (!input.signal.aborted) {
        await new Promise<void>((resolve) =>
          input.signal.addEventListener('abort', () => resolve(), { once: true })
        )
      }
      return
    }
    if (input.prompt.includes('Internal asynchronous work report')) {
      const id = input.mcpServers![0]!.env!['COWOO_MESSAGE_ID']!
      expect(chief.isInternalResponse(id)).toBe(true)
      expect(chief.publishReportUpdate(id, 'Owner update')).toBe(
        chief.publishReportUpdate(id, 'Duplicate update')
      )
    }
    yield { type: 'message_delta', text: 'Finished' }
  })

  try {
    const { manager, project } = repository.createProjectWithManager({
      name: 'Project',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    const first = chief.send({ content: 'Already started' })!
    const second = chief.send({ content: 'Pending owner request' })!
    await vi.waitFor(() => expect(inputs).toHaveLength(1))

    const reportFor = (text: string) => {
      const thread = repository.createThread({ projectId: project.id })
      const source = {
        ...createStreamingAgentMessage(thread.id, manager.id),
        content: text,
        status: 'done' as const,
        turnAnchor: false
      }
      insertMessageRow(db, source)
      return {
        id: source.id,
        requestMessageId: first.id,
        sourceThreadId: thread.id,
        sourceMessageId: source.id
      }
    }
    const report = reportFor('Current asynchronous result')
    const obsolete = reportFor('Superseded result')
    expect(chief.enqueueReport(report, manager.id)).toBe(false)
    expect(chief.registerReportSource(first.id, report.sourceThreadId, manager.id)).toBe(true)
    expect(chief.registerReportSource(first.id, obsolete.sourceThreadId, manager.id)).toBe(true)
    expect(chief.enqueueReport(report, 'other-agent')).toBe(false)
    expect(chief.enqueueReport(report, manager.id)).toBe(true)
    expect(chief.enqueueReport({ ...report, id: 'same-source-retry' }, manager.id)).toBe(false)
    expect(chief.enqueueReport(obsolete, manager.id)).toBe(true)
    chief.revokeReportSource(first.id, obsolete.sourceThreadId, manager.id)

    await runner.stop()
    runner = newRunner()
    chief = newChief(runner)
    chief.recover()
    await vi.waitFor(
      () => {
        expect(inputs).toHaveLength(3)
        expect(chief.get().status).toBe('idle')
      },
      { timeout: 4000 }
    )
    expect(inputs[1]?.prompt).toContain(second.content)
    expect(inputs[2]?.prompt).toContain('Current asynchronous result')
    expect(inputs[2]?.prompt).not.toContain('Superseded result')
    const messages = listThreadMessagesFromDb(db, CHIEF_THREAD_ID)
    expect(messages.filter(({ senderType }) => senderType === 'user').map(({ id }) => id)).toEqual([
      first.id,
      second.id
    ])
    expect(messages.filter(({ content }) => content === 'Owner update')).toHaveLength(1)
    expect(messages.filter(({ turnAnchor }) => turnAnchor)).toHaveLength(1)
  } finally {
    await runner.stop()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    database.close()
    await rm(root, { recursive: true, force: true })
  }
})
