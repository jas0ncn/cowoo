import { ClaudeSdkAdapter } from '@cowoo/agent-engine'
import type { DaemonWsEvent, Message } from '@cowoo/shared'
import { Hono } from 'hono'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import { insertAgentPublication } from '../../chat/messages/agent-publication.js'
import {
  createStreamingAgentMessage,
  insertMessageRow
} from '../../chat/messages/thread-message-store.js'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { writeDaemonRuntimeFile } from '../../server/daemon-runtime-file.js'
import { registerThreadRoutes } from '../../server/daemon-thread-routes.js'
import { EngineSettingsStore } from '../../settings/engine-settings-store.js'
import { ThreadTurnRunner } from './thread-turn-runner.js'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  vi.restoreAllMocks()
})

function setup() {
  const home = mkdtempSync(join(tmpdir(), 'cowoo-settlement-'))
  writeFileSync(
    join(home, 'engine-settings.json'),
    JSON.stringify({ claude: { executableOverride: process.execPath } })
  )
  const paths = resolveCowooPaths(home)
  const database = new CowooDatabase(paths.dbFile)
  const { db } = database
  const memoryStore = new AgentMemoryStore(paths)
  const engineSettingsStore = new EngineSettingsStore(paths)
  const repository = new ProjectRepository(db, paths, memoryStore, engineSettingsStore)
  const { manager, thread } = repository.createProjectWithManager({
    name: 'Turn settlement',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const events: DaemonWsEvent[] = []
  const broadcast = vi.fn((event: DaemonWsEvent) => {
    events.push(event)
  })
  const deps = {
    db,
    paths,
    repository,
    memoryStore,
    engineSettingsStore,
    broadcast,
    getDaemonUrl: () => 'http://127.0.0.1:0',
    daemonToken: 'test-token-12345678'
  }
  const turnRunner = new ThreadTurnRunner(deps)
  const app = new Hono()
  registerThreadRoutes(app, { ...deps, turnRunner })
  cleanups.push(async () => {
    await turnRunner.stop()
    database.close()
    rmSync(home, { recursive: true, force: true })
  })
  const abort = async (id: string, threadId = thread.id) => {
    const response = await app.request(`/api/threads/${threadId}/messages/${id}/abort`, {
      method: 'POST'
    })
    expect(response.status).toBe(200)
    return response.json()
  }
  const publish = (turnId: string) =>
    insertAgentPublication(
      db,
      {
        threadId: thread.id,
        turnId,
        agentId: manager.id,
        text: 'Published reply',
        now: Date.now(),
        direct: true
      },
      [manager]
    ).message
  const updates = () => events.filter((e) => e.kind === 'message_updated').map((e) => e.message)
  const anchor = createStreamingAgentMessage(thread.id, manager.id)
  return { ...deps, home, turnRunner, manager, thread, events, abort, publish, updates, anchor }
}

it('retries a locked Feishu turn atomically without exposing it to orphan recovery or losing its reply', async () => {
  const { db, paths, turnRunner, manager, thread, repository, publish, broadcast, updates } =
    setup()
  const writer = new DatabaseSync(paths.dbFile)
  const locked = Promise.withResolvers<void>()
  let turn!: Message
  vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* () {
    yield { type: 'session_init', nativeSessionId: 'test-session' }
    publish(turn.id)
    writer.exec('BEGIN IMMEDIATE')
    locked.resolve()
    yield { type: 'turn_complete', nativeTurnId: 'test-turn' }
  })
  try {
    turn = turnRunner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: manager.id,
      content: 'Hello',
      origin: { provider: 'feishu', externalMessageId: 'om-test', externalChatId: 'oc-test' }
    }).agentMessage!
    await locked.promise
    await vi.waitFor(() => expect(turnRunner.activeMessageSnapshot(turn).status).toBe('done'))
    expect(turnRunner.hasActiveTurnsInThread(thread.id)).toBe(true)
    expect(turnRunner.getActiveTurn(thread.id, manager.id, turn.id)).toBeUndefined()
    expect(turnRunner.canUseTurnConversation(thread.id, manager.id, turn.id)).toBe(false)
    expect(turnRunner.abortTurn(thread.id, turn.id)).toBe(false)
    expect(
      turnRunner
        .listThreadMessages(thread.id)
        .filter((m) => m.id === turn.id || m.turnId === turn.id)
    ).toMatchObject([{ status: 'streaming' }, { turnPending: true }])
    expect(updates()).toEqual([])
    broadcast.mockImplementationOnce(() => {
      throw new Error('Missed anchor update')
    })
    writer.exec('COMMIT')
    await vi.waitFor(() => expect(repository.getThreadById(thread.id)?.status).toBe('idle'))
    const list = turnRunner.listThreadMessages(thread.id)
    const anchor = list.find((m) => m.id === turn.id)
    const reply = list.find((m) => m.turnId === turn.id)
    expect(anchor).toMatchObject({ id: turn.id, status: 'done', nativeTurnId: 'test-turn' })
    expect(reply).toMatchObject({
      turnId: turn.id,
      content: 'Published reply',
      nativeTurnId: 'test-turn'
    })
    expect(reply?.turnPending).toBeUndefined()
    expect(updates()).toEqual([reply])
    expect(
      db.prepare('SELECT streaming_owner_id FROM messages WHERE id = ?').get(turn.id)
        ?.streaming_owner_id
    ).toBeNull()
  } finally {
    writer.close()
  }
})

it('stops only the orphaned anchor, releases its pending reply and repairs a running thread', async () => {
  const { db, thread, repository, abort, anchor, publish, updates, events } = setup()
  repository.updateThreadStatus(thread.id, 'running')
  insertMessageRow(db, anchor, undefined, randomUUID())
  const reply = publish(anchor.id)
  expect(await abort(anchor.id, 'unrelated')).toEqual({ aborted: false })
  expect(await abort(reply.id)).toEqual({ aborted: false })
  expect(events).toEqual([])
  expect(await abort(anchor.id)).toEqual({ aborted: true })
  expect(updates()).toMatchObject([
    { id: anchor.id, status: 'aborted', completedAt: expect.any(Number) },
    { id: reply.id, content: reply.content, status: 'done' }
  ])
  expect(updates()[1]?.turnPending).toBeUndefined()
  expect(
    db
      .prepare('SELECT streaming_owner_id, streaming_owner_pid FROM messages WHERE id = ?')
      .get(anchor.id)
  ).toMatchObject({ streaming_owner_id: null, streaming_owner_pid: null })
  expect(events.at(-1)).toMatchObject({
    kind: 'thread_status_changed',
    threadId: thread.id,
    status: 'idle'
  })
  expect(repository.getThreadById(thread.id)?.status).toBe('idle')
})

it.each(['done', 'aborted', 'error'] as const)(
  'replays the settled %s anchor and publications without overwriting the result',
  async (status) => {
    const { db, abort, anchor, publish, updates } = setup()
    insertMessageRow(db, { ...anchor, status, completedAt: 42, content: 'Original' })
    const reply = publish(anchor.id)
    if (status !== 'error')
      db.prepare('UPDATE messages SET turn_pending = 0 WHERE id = ?').run(reply.id)
    expect(await abort(anchor.id)).toEqual({ aborted: false })
    expect(updates()[1]?.turnPending).toBeUndefined()
    expect(updates()).toMatchObject([
      { id: anchor.id, status, completedAt: 42, content: 'Original' },
      { id: reply.id, content: reply.content }
    ])
  }
)

it.each(['legacy', 'identified', 'replaced file'])(
  'protects a live sibling (%s) when stopping a stale turn in the same thread',
  async (kind) => {
    const { db, home, manager, thread, repository, abort, anchor, publish, updates } = setup()
    const owner = kind === 'legacy' ? undefined : randomUUID()
    if (kind !== 'replaced file')
      writeDaemonRuntimeFile(join(home, 'daemon.json'), {
        pid: process.ppid,
        host: '127.0.0.1',
        port: 54321,
        token: 'sibling-token-12345678',
        instanceId: owner,
        startedAt: Date.now()
      })
    repository.updateThreadStatus(thread.id, 'running')
    insertMessageRow(db, anchor, undefined, owner)
    if (owner)
      db.prepare('UPDATE messages SET streaming_owner_pid = ? WHERE id = ?').run(
        process.ppid,
        anchor.id
      )
    const reply = publish(anchor.id)
    const orphan = createStreamingAgentMessage(thread.id, manager.id)
    insertMessageRow(db, orphan, undefined, kind === 'legacy' ? randomUUID() : undefined)
    expect(await abort(anchor.id)).toEqual({ aborted: false })
    expect(await abort(orphan.id)).toEqual({ aborted: true })
    expect(updates()).toMatchObject([{ id: orphan.id, status: 'aborted' }])
    expect(repository.getThreadById(thread.id)?.status).toBe('running')
    expect(
      db.prepare('SELECT turn_pending FROM messages WHERE id = ?').get(reply.id)?.turn_pending
    ).toBe(1)
  }
)

it('also repairs orphaned turns through the composer Stop path', () => {
  const { db, thread, manager, turnRunner, anchor, updates } = setup()
  insertMessageRow(db, anchor)
  const second = createStreamingAgentMessage(thread.id, manager.id)
  insertMessageRow(db, second)
  expect(turnRunner.abortThread(thread.id)).toBe(true)
  expect(
    updates()
      .map((m) => m.id)
      .toSorted()
  ).toEqual([anchor.id, second.id].toSorted())
  expect(updates().every((m) => m.status === 'aborted')).toBe(true)
  expect(turnRunner.abortThread(thread.id)).toBe(false)
})

it('retries Stop on a transient writer lock and retains the pending handoff guard', async () => {
  const { db, paths, thread, repository, abort, anchor, events } = setup()
  repository.updateThreadStatus(thread.id, 'running')
  insertMessageRow(db, anchor)
  db.prepare(
    `INSERT INTO handoff_events(id, thread_id, source_message_id, from_agent_id, to_agent_id,
    pair_key, title, content, status, created_at)
    VALUES ('pending', ?, ?, 'a', 'b', 'a:b', 'Review', 'Confirm', 'pending_confirm', ?)`
  ).run(thread.id, anchor.id, Date.now())
  const writer = new DatabaseSync(paths.dbFile)
  try {
    writer.exec('BEGIN IMMEDIATE')
    const stopped = abort(anchor.id)
    await new Promise((resolve) => setTimeout(resolve, 35))
    expect(events).toEqual([])
    writer.exec('COMMIT')
    expect(await stopped).toEqual({ aborted: true })
    expect(repository.getThreadById(thread.id)?.status).toBe('paused_guard')
    expect(events.map((e) => e.kind)).toEqual(['message_updated', 'thread_status_changed'])
  } finally {
    writer.close()
  }
})
