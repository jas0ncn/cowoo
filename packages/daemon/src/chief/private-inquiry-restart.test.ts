import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClaudeSdkAdapter, type AgentTurnInput } from '@cowoo/agent-engine'
import { CHIEF_AGENT_ID, CHIEF_THREAD_ID } from '@cowoo/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { createUserMessage, insertMessageRow } from '../chat/messages/thread-message-store.js'
import { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ChiefSessionService } from './chief-session.js'
import { PrivateInquiryService } from './private-inquiry-service.js'

const cleanups: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  cleanups.splice(0).forEach((c) => c())
})

/** One daemon "process": opens the same on-disk database again, as after a restart. */
function boot(root: string) {
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const database = new CowooDatabase(paths.dbFile)
  const { db } = database
  const memoryStore = new AgentMemoryStore(paths)
  const repository = new ProjectRepository(db, paths, memoryStore)
  let service!: PrivateInquiryService
  const runner = new ThreadTurnRunner({
    db,
    paths,
    repository,
    memoryStore,
    broadcast: () => undefined,
    getDaemonUrl: () => 'http://127.0.0.1:1',
    daemonToken: 't',
    turnMcpCredentials: new TurnMcpCredentials(),
    isPrivateInquiryThread: (id) => service.store.isPrivateThread(id),
    onTurnFinished: (...args) => service.turnFinished(...args)
  })
  const chief = new ChiefSessionService(
    db,
    paths,
    runner,
    () => undefined,
    () => ({
      engine: null,
      model: null,
      permissionMode: 'ask',
      reasoning: null
    })
  )
  service = new PrivateInquiryService({
    db,
    repository,
    runner,
    broadcast: () => undefined,
    enqueueChiefReply: (t, r, q) => chief.enqueuePrivateReply(t, r, q)
  })
  const stop = async () => {
    await runner.stop()
    database.close()
  }
  return { db, repository, service, stop }
}

async function world() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-private-restart-'))
  cleanups.push(() => rmSync(root, { force: true, recursive: true }))
  let proc = boot(root)
  const web = proc.repository.createProjectWithManager({
    name: 'Web',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const request = createUserMessage(CHIEF_THREAD_ID, CHIEF_AGENT_ID, 'Can the Web launch slip?')
  insertMessageRow(proc.db, request)
  cleanups.push(() => void proc.stop().catch(() => undefined))
  return {
    web,
    request,
    get proc() {
      return proc
    },
    async restart() {
      await proc.stop()
      proc = boot(root)
      return proc
    }
  }
}

const ask = (w: Awaited<ReturnType<typeof world>>, key = 'k', text = 'Is the date at risk?') =>
  w.proc.service.ask({
    originKey: w.request.id,
    requestMessageId: w.request.id,
    projectId: w.web.project.id,
    recipientAgentId: w.web.manager.id,
    content: text,
    idempotencyKey: key
  })

const chiefReports = (db: CowooDatabase['db']) =>
  db.prepare('SELECT source_message_id FROM chief_turns WHERE source_message_id IS NOT NULL').all()

function hangingEngine(prompts: string[] = []) {
  return vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* (
    input: AgentTurnInput
  ) {
    prompts.push(input.prompt)
    yield { type: 'message_delta', text: '' }
    await new Promise<void>((resolve) =>
      input.signal.addEventListener('abort', () => resolve(), { once: true })
    )
  })
}

describe('private inquiry restart recovery', () => {
  it('re-asks an in-flight question once after a restart and delivers one report', async () => {
    const prompts: string[] = []
    hangingEngine(prompts)
    const w = await world()
    const first = ask(w)
    await vi.waitFor(() => expect(prompts).toHaveLength(1))

    const proc = await w.restart()
    // The old turn died with the process: the exchange must not look finished.
    expect(proc.db.prepare('SELECT state FROM chief_private_exchanges').get()).toEqual({
      state: 'dispatched'
    })
    proc.service.recover()
    await vi.waitFor(() => expect(prompts).toHaveLength(2))
    expect(prompts[1]).toContain('Is the date at risk?')
    expect(proc.db.prepare('SELECT COUNT(*) AS n FROM chief_private_exchanges').get()).toEqual({
      n: 1
    })

    const answered = proc.service.reply(first.threadId, w.web.manager.id, 'No risk')
    expect(answered.delivered).toBe(true)
    expect(chiefReports(proc.db)).toHaveLength(1)
    expect(() => proc.service.reply(first.threadId, w.web.manager.id, 'again')).toThrow()
    expect(chiefReports(proc.db)).toHaveLength(1)
  })

  it('hands an answered but undelivered reply over exactly once across restarts', async () => {
    hangingEngine()
    const w = await world()
    const first = ask(w)
    // Crash window: reply stored, process dies before the internal event is queued.
    const store = w.proc.service.store
    store.claimNext(first.threadId)
    store.recordReply(first.id, w.web.manager.id, 'No risk')
    expect(chiefReports(w.proc.db)).toHaveLength(0)

    const proc = await w.restart()
    proc.service.recover()
    expect(chiefReports(proc.db)).toHaveLength(1)
    expect(proc.service.store.listUndeliveredReplies()).toEqual([])

    const again = await w.restart()
    again.service.recover()
    expect(chiefReports(again.db)).toHaveLength(1)
  })

  it('does not duplicate when the event was queued but delivery was not recorded', async () => {
    hangingEngine()
    const w = await world()
    const first = ask(w)
    const store = w.proc.service.store
    store.claimNext(first.threadId)
    const { replyMessageId } = store.recordReply(first.id, w.web.manager.id, 'No risk')
    // Event queued, then crash before markReplyDelivered.
    const queued = w.proc.db
      .prepare(`INSERT INTO chief_turns (id, request_message_id, source_thread_id, source_message_id)
        VALUES ('t1', ?, ?, ?)`)
      .run(w.request.id, first.threadId, replyMessageId)
    expect(queued.changes).toBe(1)

    const proc = await w.restart()
    proc.service.recover()
    proc.service.recover()
    expect(chiefReports(proc.db)).toHaveLength(1)
    expect(proc.service.store.listUndeliveredReplies()).toEqual([])
  })

  it('does not re-ask a cancelled coordination after a restart', async () => {
    const prompts: string[] = []
    hangingEngine(prompts)
    const w = await world()
    const first = ask(w)
    await vi.waitFor(() => expect(prompts).toHaveLength(1))
    // Crash right after the user cancelled but before the exchange row was updated.
    w.proc.db
      .prepare("UPDATE chief_private_coordinations SET state = 'cancelled' WHERE id = ?")
      .run(first.coordinationId)

    const proc = await w.restart()
    proc.service.recover()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(prompts).toHaveLength(1)
    expect(proc.db.prepare('SELECT state FROM chief_private_exchanges').get()).toEqual({
      state: 'cancelled'
    })
    expect(chiefReports(proc.db)).toEqual([])
  })
})
