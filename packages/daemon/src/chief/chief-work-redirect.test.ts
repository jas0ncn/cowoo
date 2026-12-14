import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClaudeSdkAdapter } from '@cowoo/agent-engine'
import { CHIEF_THREAD_ID, formatThreadLink, type Message } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  createStreamingAgentMessage,
  insertMessageRow,
  listThreadMessagesFromDb
} from '../chat/messages/thread-message-store.js'
import { setHandoffStatus } from '../coordinator/handoffs/handoff-dispatcher.js'
import { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { createChiefWorkMcpTools } from '../mcp/chief-work-mcp-tools.js'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ChiefSessionService } from './chief-session.js'
import { readChiefDispatchReceipt, recoverChiefWorkDispatches } from './chief-work-dispatch.js'
import { FollowUpsStore } from './follow-ups-store.js'
import { handleChiefReport } from './follow-ups/follow-up-report.js'
import { FollowUpService } from './follow-ups/follow-up-service.js'

const broadcast = () => undefined

it('gives an owner redirect priority over patrol and preserves only current deliveries across restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-chief-redirect-'))
  vi.stubEnv('COWOO_DAEMON_RUNTIME_FILE', join(root, 'daemon.json'))
  const paths = resolveCowooPaths(root)
  const followUps = new FollowUpsStore(paths)
  let now = Date.parse('2026-03-02T10:00:00Z')
  const settings = () => ({
    engine: 'claude' as const,
    model: null,
    permissionMode: 'ask' as const,
    reasoning: null,
    projectDirectory: join(root, 'projects'),
    dailyReviewEnabled: true,
    dailyReviewTime: '09:00'
  })
  function open() {
    const database = new CowooDatabase(paths.dbFile)
    const { db } = database
    const memoryStore = new AgentMemoryStore(paths)
    const repository = new ProjectRepository(db, paths, memoryStore)
    const runner = new ThreadTurnRunner({
      db,
      repository,
      paths,
      memoryStore,
      broadcast,
      getDaemonUrl: () => 'http://127.0.0.1:0',
      daemonToken: 'test-token',
      turnMcpCredentials: new TurnMcpCredentials(),
      onChiefTurnFinished: (id) => chief.turnFinished(id)
    })
    const chief = new ChiefSessionService(db, paths, runner, broadcast, settings)
    const tools = createChiefWorkMcpTools({
      db,
      repository,
      paths,
      memoryStore,
      getProjectDirectory: () => settings().projectDirectory,
      isActive: ({ threadId, agentId, sourceMessageId }) =>
        runner.canUseTurnConversation(threadId, agentId, sourceMessageId),
      registerReportSource: (...args) => {
        chief.registerReportSource(...args)
      },
      enqueueReport: (...args) => chief.enqueueReport(...args),
      onMessagePublished: broadcast,
      onHandoffUpdated: broadcast,
      onPublicDeliveriesCommitted: broadcast,
      onProjectCreated: broadcast,
      onThreadCreated: broadcast,
      onAgentCreated: broadcast
    })
    const { patrol } = new FollowUpService({
      db,
      paths,
      settings: { get: settings },
      followUps,
      runner: chief,
      now: () => now
    })
    return { database, db, repository, runner, chief, tools, patrol }
  }

  let runtime = open()
  const { project, manager } = runtime.repository.createProjectWithManager({
    name: 'Launch',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const thread = runtime.repository.createThread({ projectId: project.id, title: 'Launch' })
  const link = formatThreadLink(project.id, thread.id)
  const calls: string[] = []
  const deliveries = new Map<string, { messageId: string; handoffId: string }>()
  const patrolStarted = Promise.withResolvers<void>()
  const patrolErrors: unknown[] = []
  let holdFirstPatrol = true

  const adapter = vi
    .spyOn(ClaudeSdkAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      const env = input.mcpServers![0]!.env!
      const caller = {
        projectId: env.COWOO_PROJECT_ID!,
        threadId: env.COWOO_THREAD_ID!,
        agentId: env.COWOO_AGENT_ID!,
        sourceMessageId: env.COWOO_MESSAGE_ID!
      }
      const call = async (name: string, args: object) => {
        const result = await runtime.tools.call(caller, name, args)
        if (result.isError) throw new Error(result.content[0]?.text)
        return JSON.parse(result.content[0]!.text)
      }
      const dispatch = async (operationKey: string, supersedesMessageId?: string) => {
        const target = await call('chief_inspect_destination', { link, agentId: manager.id })
        const result = await call('chief_dispatch_work', {
          link,
          agentId: manager.id,
          revision: target.revision,
          operationKey,
          text: operationKey,
          supersedesMessageId
        })
        deliveries.set(operationKey, result)
      }
      calls.push(input.prompt)
      if (caller.threadId === CHIEF_THREAD_ID) {
        if (input.prompt.includes('Scheduled follow-up patrol')) {
          const rejected = await runtime.tools.call(caller, 'chief_dispatch_work', {})
          expect(rejected.content[0]?.text).toContain('active Chief user request')
          if (holdFirstPatrol) {
            holdFirstPatrol = false
            patrolStarted.resolve()
            if (!input.signal.aborted) {
              await new Promise<void>((resolve) =>
                input.signal.addEventListener('abort', () => resolve(), { once: true })
              )
            }
            try {
              runtime.chief.publishReportUpdate(caller.sourceMessageId, 'Stale patrol update')
            } catch (error) {
              patrolErrors.push(error)
            }
            return
          }
        } else if (input.prompt.includes('Internal asynchronous work report')) {
          runtime.chief.publishReportUpdate(
            caller.sourceMessageId,
            input.prompt.includes('Unrelated reply')
              ? 'Unrelated owner update'
              : input.prompt.includes('Replacement reply')
                ? 'Replacement owner update'
                : 'Stale owner update'
          )
        } else if (input.prompt.endsWith('Original goal')) {
          await dispatch('old queued work')
          await dispatch('old running work')
        } else if (input.prompt.endsWith('Unrelated goal')) {
          await dispatch('unrelated work')
        } else if (input.prompt.endsWith('Redirect goal')) {
          const previousMessage = deliveries.get('old running work')!.messageId
          const target = await call('chief_inspect_destination', { link, agentId: manager.id })
          const rejected = await runtime.tools.call(caller, 'chief_dispatch_work', {
            link,
            agentId: manager.id,
            revision: target.revision,
            operationKey: 'replacement work',
            text: 'replacement work',
            supersedesMessageId: previousMessage,
            replyTo: 'missing-message'
          })
          expect(rejected.isError).toBe(true)
          expect(
            readChiefDispatchReceipt(runtime.db, previousMessage)?.supersededByRequestId
          ).toBeNull()
          await dispatch('replacement work', previousMessage)
        }
      }
      yield { type: 'message_delta', text: 'Finished' }
    })
  function reply(operationKey: string, content: string) {
    const message: Message = {
      ...createStreamingAgentMessage(thread.id, manager.id),
      content,
      status: 'done',
      turnAnchor: false,
      replyToMessageId: deliveries.get(operationKey)!.messageId
    }
    insertMessageRow(runtime.db, message)
    return message
  }
  try {
    const initial = await followUps.read({ kind: 'chief' })
    await followUps.write(
      { kind: 'chief' },
      '## Launch\n- Next: 2026-03-02 09:00Z',
      initial.version
    )
    const original = runtime.chief.send({ content: 'Original goal' })!
    const unrelated = runtime.chief.send({ content: 'Unrelated goal' })!
    await vi.waitFor(() => {
      expect([...deliveries.keys()], JSON.stringify(calls)).toEqual([
        'old queued work',
        'old running work',
        'unrelated work'
      ])
      expect(runtime.chief.get().status).toBe('idle')
    })
    const oldRunning = deliveries.get('old running work')!
    setHandoffStatus(runtime.db, oldRunning.handoffId, 'dispatched')
    const oldAnchor = createStreamingAgentMessage(thread.id, manager.id)
    insertMessageRow(runtime.db, oldAnchor, oldRunning.handoffId)
    const proactive = () =>
      handleChiefReport(
        runtime.db,
        runtime.patrol,
        {
          projectId: project.id,
          threadId: thread.id,
          agentId: manager.id,
          sourceMessageId: oldAnchor.id
        },
        {
          threadLink: link,
          facts: 'Old proactive report',
          impact: 'Previous delivery date'
        }
      )
    expect(await proactive()).toMatchObject({ isError: false })
    const oldQueued = deliveries.get('old queued work')!
    setHandoffStatus(runtime.db, oldQueued.handoffId, 'pending_confirm')

    const firstPatrol = runtime.patrol.tick()
    await Promise.race([
      patrolStarted.promise,
      firstPatrol.then(() => {
        throw new Error('Patrol did not start')
      })
    ])
    const oldReply = reply('old running work', 'Old report queued during patrol')
    runtime.tools.onProjectPublication(oldReply)
    expect(
      runtime.db
        .prepare('SELECT state FROM chief_turns WHERE source_message_id = ?')
        .get(oldReply.id)
    ).toMatchObject({ state: 'queued' })
    expect(calls.at(-1)).toContain('Old proactive report')
    const redirect = runtime.chief.send({ content: 'Redirect goal' })!
    expect((await firstPatrol)?.outcome).toBe('failed')
    await vi.waitFor(() => {
      expect(deliveries.has('replacement work')).toBe(true)
      expect(runtime.chief.get().status).toBe('idle')
    })
    expect(patrolErrors).toHaveLength(1)
    expect(readChiefDispatchReceipt(runtime.db, oldQueued.messageId)).toMatchObject({
      handoffStatus: 'cancelled',
      supersededByRequestId: redirect.id
    })
    expect(readChiefDispatchReceipt(runtime.db, oldRunning.messageId)).toMatchObject({
      handoffStatus: 'dispatched',
      supersededByRequestId: redirect.id,
      replies: [{ messageId: oldReply.id }]
    })
    expect(
      runtime.db
        .prepare('SELECT state FROM chief_turns WHERE source_message_id = ?')
        .get(oldReply.id)
    ).toMatchObject({ state: 'finished' })

    await runtime.runner.stop()
    runtime.database.close()
    runtime = open()
    recoverChiefWorkDispatches(runtime.db)
    runtime.runner.resumeConversation()
    runtime.chief.recover()

    expect((await proactive()).content[0]?.text).toMatch(/superseded/)
    const late = reply('old running work', 'Late old reply after restart')
    runtime.tools.onProjectPublication(late)
    expect(
      runtime.chief.enqueueReport(
        {
          id: late.id,
          requestMessageId: original.id,
          sourceThreadId: thread.id,
          sourceMessageId: late.id
        },
        manager.id
      )
    ).toBe(false)
    expect(
      runtime.db.prepare('SELECT 1 FROM chief_turns WHERE source_message_id = ?').get(late.id)
    ).toBeUndefined()
    runtime.tools.onProjectPublication(reply('unrelated work', 'Unrelated reply'))
    runtime.tools.onProjectPublication(reply('replacement work', 'Replacement reply'))
    await vi.waitFor(() => {
      const messages = listThreadMessagesFromDb(runtime.db, CHIEF_THREAD_ID)
      expect(messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            content: 'Unrelated owner update',
            replyToMessageId: unrelated.id
          }),
          expect.objectContaining({
            content: 'Replacement owner update',
            replyToMessageId: redirect.id
          })
        ])
      )
      expect(runtime.chief.get().status).toBe('idle')
    })
    now += 24 * 60 * 60_000
    expect((await runtime.patrol.tick())?.outcome).toBe('completed')
    now += 24 * 60 * 60_000
    expect((await runtime.patrol.tick())?.outcome).toBe('completed')
    expect(
      calls
        .filter((prompt) => prompt.includes('Scheduled follow-up patrol'))
        .slice(1)
        .join('\n')
    ).not.toContain('Old proactive report')
    expect(calls.join('\n')).not.toMatch(
      /Old report queued during patrol|Late old reply after restart|old queued work|old running work/
    )
    expect(
      listThreadMessagesFromDb(runtime.db, CHIEF_THREAD_ID).map(({ content }) => content)
    ).not.toContain('Stale patrol update')
    expect(readChiefDispatchReceipt(runtime.db, oldRunning.messageId)?.replies).toEqual([
      { messageId: oldReply.id },
      { messageId: late.id }
    ])
  } finally {
    await runtime.runner.stop()
    runtime.database.close()
    adapter.mockRestore()
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  }
})
