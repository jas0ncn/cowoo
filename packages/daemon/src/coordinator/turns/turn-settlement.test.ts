import { ClaudeSdkAdapter } from '@cowoo/agent-engine'
import type { DaemonWsEvent, Message } from '@cowoo/shared'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import { insertAgentPublication } from '../../chat/messages/agent-publication.js'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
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
  cleanups.push(async () => {
    await turnRunner.stop()
    database.close()
    rmSync(home, { recursive: true, force: true })
  })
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
  return { ...deps, home, turnRunner, manager, thread, events, publish, updates }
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
