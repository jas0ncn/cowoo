import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AutomationStore } from '../../automations/automation-store.js'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { WooSettingsStore } from '../../settings/woo-settings-store.js'
import { ModelCatalogStore } from '../../engine-models/model-catalog-store.js'
import { createDaemonModelSync } from '../../engine-models/create-model-sync-service.js'
import { engineModelSourceFingerprint } from '../../engine-models/model-catalog-service.js'
import {
  cacheReasoningCatalog,
  CodexAppServerAdapter,
  type AgentTurnInput
} from '@cowoo/agent-engine'
import { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { EngineSettingsStore } from '../../settings/engine-settings-store.js'
import { ThreadTurnRunner } from './thread-turn-runner.js'

const firstModel = 'first-model'
const secondModel = 'second-model'
const low = { model: firstModel, effort: 'low' }
const high = { model: firstModel, effort: 'high' }
const secondHigh = { model: secondModel, effort: 'high' }

let directory: string
let database: CowooDatabase

function markTurnReplied(runner: ThreadTurnRunner, input: AgentTurnInput) {
  const [threadId, agentId, sourceMessageId] = input.turnKey?.split(':') ?? []
  if (threadId && agentId && sourceMessageId)
    runner.recordTurnAction({ threadId, agentId, sourceMessageId }, 'send_message')
}

function writeCatalog() {
  writeFileSync(
    join(directory, 'models_cache.json'),
    JSON.stringify({
      models: [
        { slug: firstModel, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }] },
        { slug: secondModel, supported_reasoning_levels: [{ effort: 'high' }] }
      ]
    })
  )
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'cowoo-reasoning-'))
  vi.stubEnv('CODEX_HOME', directory)
  writeFileSync(join(directory, 'config.toml'), `model = "${firstModel}"\n`)
  writeCatalog()
  database = new CowooDatabase(join(directory, 'cowoo.db'))
})

afterEach(() => {
  cacheReasoningCatalog('codex')
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  database.close()
  rmSync(directory, { recursive: true, force: true })
})

function setup() {
  const paths = resolveCowooPaths(join(directory, 'cowoo'))
  const memoryStore = new AgentMemoryStore(paths)
  const engineSettingsStore = new EngineSettingsStore(paths)
  const repository = new ProjectRepository(database.db, paths, memoryStore, engineSettingsStore)
  const project = repository.createProject({
    name: 'Demo',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const common = {
    scope: 'project' as const,
    projectId: project.id,
    engine: 'codex' as const,
    config: {}
  }
  const a = repository.createAgent({ ...common, name: 'First', model: firstModel, reasoning: low })
  const b = repository.createAgent({ ...common, name: 'Second', model: secondModel })
  const thread = repository.createThread({ projectId: project.id })
  const runner = new ThreadTurnRunner({
    db: database.db,
    paths,
    repository,
    memoryStore,
    engineSettingsStore,
    getDaemonUrl: () => 'http://127.0.0.1:4319',
    daemonToken: 'test-token',
    broadcast: () => {}
  })
  return { a, b, thread, paths, repository, runner, engineSettingsStore, memoryStore }
}

it('uses the first structured recipient and preserves its reasoning through queueing', async () => {
  const { runner, thread, a, b } = setup()
  const gates = new Map<string, () => void>()
  const adapter = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input: AgentTurnInput) {
      if (input.prompt.includes(' Hold')) {
        await new Promise<void>((resolve) => {
          gates.set(input.model!, resolve)
          input.signal.addEventListener('abort', () => resolve(), { once: true })
        })
      }
      yield { type: 'turn_complete' }
    })
  const steer = vi.spyOn(CodexAppServerAdapter.prototype, 'steerTurn').mockResolvedValue('accepted')
  const send = (targetAgentId: string, content: string) => ({
    threadId: thread.id,
    targetAgentId,
    content: `<mention>@${targetAgentId === a.id ? a.name : b.name}<mention> ${content}`
  })

  try {
    expect(() =>
      runner.sendUserMessage({
        ...send(a.id, 'Reject'),
        targetAgentIds: [a.id, b.id],
        reasoningByAgentId: { [a.id]: secondHigh }
      })
    ).toThrow('no longer supports')
    expect(() =>
      runner.sendUserMessage({
        ...send(a.id, 'Reject'),
        reasoningByAgentId: { [b.id]: secondHigh }
      })
    ).toThrow('must target a message recipient')
    expect(runner.listThreadMessages(thread.id)).toEqual([])
    expect(adapter).not.toHaveBeenCalled()

    runner.sendUserMessage({ ...send(a.id, 'Hold'), reasoning: high })
    await vi.waitFor(() => expect(gates.has(firstModel)).toBe(true))
    expect(adapter.mock.calls[0]?.[0]).toMatchObject(high)
    const result = runner.sendUserMessage({
      ...send(a.id, `Multi <mention>@${b.name}<mention> check the result`),
      targetAgentIds: [a.id, b.id],
      reasoning: { model: 'ignored-legacy-model', effort: 'low' },
      reasoningByAgentId: { [a.id]: low }
    })
    expect(result.agentMessages.map((message) => message.senderAgentId)).toEqual([])
    expect(result.queuedItems).toMatchObject([{ targetAgentId: a.id, reasoning: low }])
    expect(adapter).toHaveBeenCalledTimes(1)

    expect(result.userMessage?.steerStatus).toBe('pending')
    gates.get(firstModel)!()
    await vi.waitFor(() => {
      expect(adapter.mock.calls[1]?.[0]).toMatchObject(low)
      expect(adapter.mock.calls[1]?.[0].prompt).toContain(
        `The other mentioned agents ("${b.name}")`
      )
    })
    expect(steer).not.toHaveBeenCalled()

    expect(() => runner.sendUserMessage({ ...send(b.id, 'Wrong model'), reasoning: high })).toThrow(
      'no longer supports'
    )
  } finally {
    runner.abortThread(thread.id)
    await vi.waitFor(() =>
      expect(runner.listThreadMessages(thread.id).some((m) => m.status === 'streaming')).toBe(false)
    )
  }
})

it.each(['accepted', 'uncertain'] as const)(
  'does not replay a native steer when its delivery is %s as the active turn finishes',
  async (delivery) => {
    const { runner, thread, a } = setup()
    const finish = Promise.withResolvers<void>()
    const receipt = Promise.withResolvers<typeof delivery>()
    const adapter = vi
      .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
      .mockImplementation(async function* (input) {
        markTurnReplied(runner, input)
        await finish.promise
        yield { type: 'turn_complete' }
      })
    const steer = vi
      .spyOn(CodexAppServerAdapter.prototype, 'steerTurn')
      .mockReturnValue(receipt.promise)
    const send = (text: string) =>
      runner.sendUserMessage({
        threadId: thread.id,
        targetAgentId: a.id,
        content: `<mention>@${a.name}</mention> ${text}`
      })

    try {
      const first = send('Start').agentMessage!
      await vi.waitFor(() => expect(adapter).toHaveBeenCalledTimes(1))
      const { queuedItems, userMessage } = send('Change course')
      const queued = queuedItems[0]!
      const queueId = queued.id
      expect(userMessage?.id).toBe(queueId)
      expect(runner.listThreadMessages(thread.id).map(({ id }) => id)).toContain(queueId)

      await vi.waitFor(() =>
        expect(steer).toHaveBeenCalledWith(
          expect.any(String),
          expect.stringContaining(queueId),
          expect.any(String),
          []
        )
      )
      expect(runner.removeQueuedTurn(thread.id, queueId)).toBe(false)
      finish.resolve()
      await vi.waitFor(() => expect(runner.activeMessageSnapshot(first).status).toBe('done'))
      expect(runner.listThreadQueue(thread.id)).toHaveLength(1)
      expect(runner.listThreadMessages(thread.id).map(({ id }) => id)).toContain(queueId)
      receipt.resolve(delivery)

      await vi.waitFor(() =>
        expect(runner.listThreadMessages(thread.id).find(({ id }) => id === first.id)?.status).toBe(
          'done'
        )
      )
      expect(runner.listThreadQueue(thread.id)).toEqual([])
      expect(runner.listThreadMessages(thread.id).find((m) => m.id === queueId)?.steerStatus).toBe(
        delivery === 'accepted' ? undefined : 'uncertain'
      )
      expect(runner.listThreadMessages(thread.id).filter(({ id }) => id === queueId)).toEqual([
        expect.objectContaining({ senderType: 'user', content: queued.content })
      ])
      expect(
        runner.listThreadMessages(thread.id).filter(({ turnAnchor }) => turnAnchor)
      ).toHaveLength(1)
      expect(adapter.mock.calls[0]?.[0].signal.reason?.message).not.toBe('Steered by user')
      expect(adapter).toHaveBeenCalledTimes(1)
    } finally {
      finish.resolve()
      receipt.resolve(delivery)
      await runner.stop()
    }
  }
)

it('serializes rapid follow-ups and keeps the original reply target', async () => {
  const { runner, thread, a } = setup()
  const finish = Promise.withResolvers<void>()
  const receipt = Promise.withResolvers<'accepted'>()
  const run = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(async function* () {
      await finish.promise
      yield { type: 'turn_complete' }
    })
  const steer = vi
    .spyOn(CodexAppServerAdapter.prototype, 'steerTurn')
    .mockReturnValueOnce(receipt.promise)
    .mockResolvedValue('accepted')
  const send = (content: string) =>
    runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: a.id,
      content: `@${a.name} ${content}`
    })
  try {
    const first = send('Start')
    const second = send('Include dark mode').userMessage!
    const third = send('Check the home page separately').userMessage!
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce())
    expect(steer.mock.calls[0]![1]).toContain(second.id)
    receipt.resolve('accepted')
    await vi.waitFor(() => expect(runner.listThreadQueue(thread.id)).toEqual([]))
    expect(steer.mock.calls[1]![1]).toContain(third.id)
    expect(runner.getActiveTurn(thread.id, a.id, first.agentMessage!.id)?.triggerMessageId).toBe(
      first.userMessage!.id
    )
    expect(run).toHaveBeenCalledOnce()
    expect(
      runner
        .listThreadMessages(thread.id)
        .filter((m) => m.senderType === 'user')
        .map((m) => m.id)
    ).toEqual([first.userMessage!.id, second.id, third.id])
  } finally {
    receipt.resolve('accepted')
    finish.resolve()
    await runner.stop()
  }
})

it('preserves manual queue controls for scheduled work', async () => {
  const { runner, thread, a } = setup()
  const firstTurn = Promise.withResolvers<void>()
  vi.spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementationOnce(async function* () {
      await firstTurn.promise
      yield { type: 'turn_complete' }
    })
    .mockImplementation(async function* () {
      yield { type: 'turn_complete' }
    })
  const send = (text: string) =>
    runner.sendUserMessage({
      threadId: thread.id,
      forceTargetAgentId: true,
      targetAgentId: a.id,
      content: `<mention>@${a.name}</mention> ${text}`
    })
  try {
    const initial = send('Start').userMessage!
    const dropped = send('Remove this').queuedItems[0]!
    const queued = send('Continue').queuedItems[0]!
    expect(runner.removeQueuedTurn(thread.id, dropped.id)).toBe(true)
    expect(
      runner
        .listThreadMessages(thread.id)
        .filter(({ senderType }) => senderType === 'user')
        .map(({ id }) => id)
    ).toEqual([initial.id])
    firstTurn.resolve()
    await vi.waitFor(() => {
      expect(
        runner
          .listThreadMessages(thread.id)
          .filter(({ senderType }) => senderType === 'user')
          .map(({ id }) => id)
      ).toEqual([initial.id, queued.id])
    })
  } finally {
    firstTurn.resolve()
    await runner.stop()
  }
})

it('waits for normal completion on rejected steering and dispatches once', async () => {
  const finish = Promise.withResolvers<void>()
  const { runner, thread, a } = setup()
  const steer = vi.spyOn(CodexAppServerAdapter.prototype, 'steerTurn').mockResolvedValue('rejected')
  const adapter = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementationOnce(async function* (input) {
      markTurnReplied(runner, input)
      yield { type: 'session_init', nativeSessionId: 'original-session' }
      yield { type: 'message_delta', text: 'Before steering' }
      input.signal.addEventListener('abort', () => finish.resolve(), { once: true })
      await finish.promise
      yield { type: 'turn_complete' }
    })
    .mockImplementationOnce(async function* (input) {
      markTurnReplied(runner, input)
      yield { type: 'message_delta', text: 'After steering' }
      yield { type: 'turn_complete' }
    })
  const send = (content: string) =>
    runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: a.id,
      content: `<mention>@${a.name}<mention> ${content}`
    })

  try {
    const firstReply = send('Start').agentMessage!
    await vi.waitFor(() => expect(adapter).toHaveBeenCalledTimes(1))
    const { userMessage } = send('Guide')
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce())
    expect(adapter.mock.calls[0]?.[0].signal.aborted).toBe(false)
    expect(userMessage?.steerStatus).toBe('pending')
    finish.resolve()

    await vi.waitFor(() => {
      const messages = runner.listThreadMessages(thread.id)
      expect(messages).toMatchObject([
        { senderType: 'user', content: `<mention>@${a.name}<mention> Start` },
        { id: firstReply.id, content: '', status: 'done' },
        { senderType: 'user', content: `<mention>@${a.name}<mention> Guide` },
        { senderType: 'agent', content: '', status: 'done' }
      ])
      expect(messages[3]?.id).not.toBe(firstReply.id)
    })
    expect(adapter.mock.calls[1]?.[0]).toMatchObject({
      prompt: `<mention>@${a.name}<mention> Guide`,
      resumeHandle: { nativeSessionId: 'original-session' }
    })
  } finally {
    runner.abortThread(thread.id)
    await vi.waitFor(() =>
      expect(runner.listThreadMessages(thread.id).some((m) => m.status === 'streaming')).toBe(false)
    )
  }
})

it('revalidates queued preferences against a changed model and inherits the matching engine setting', async () => {
  const { runner, thread, a, repository, engineSettingsStore } = setup()
  let finish: (() => void) | undefined
  const adapter = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      if (input.prompt.includes(' Hold')) {
        await new Promise<void>((resolve) => {
          finish = resolve
          input.signal.addEventListener('abort', () => resolve(), { once: true })
        })
      }
      yield { type: 'turn_complete' }
    })
  const send = (content: string) => ({
    threadId: thread.id,
    targetAgentId: a.id,
    content: `<mention>@${a.name}<mention> ${content}`
  })
  try {
    await engineSettingsStore.update('codex', {
      defaultModel: secondModel,
      defaultReasoning: secondHigh
    })
    runner.sendUserMessage(send('Hold'))
    await vi.waitFor(() => expect(finish).toBeDefined())
    expect(adapter.mock.calls[0]?.[0]).toMatchObject(low)
    runner.sendUserMessage({ ...send('Queued'), reasoning: high })
    expect(repository.updateAgentConfig(a.id, { model: secondModel })?.reasoning).toBeNull()
    finish?.()
    await vi.waitFor(() => expect(adapter.mock.calls[1]?.[0]).toMatchObject(secondHigh))
  } finally {
    runner.abortThread(thread.id)
    await vi.waitFor(() =>
      expect(runner.listThreadMessages(thread.id).some((m) => m.status === 'streaming')).toBe(false)
    )
  }
})

it('persists the explicitly assigned agent for an automation', async () => {
  const { a, paths, repository, memoryStore, engineSettingsStore } = setup()
  await memoryStore.writeIdentity(a, 'I review changes for regressions.')
  await engineSettingsStore.update('codex', { defaultReasoning: high })
  repository.updateAgentConfig(a.id, { permissionMode: 'ask' })
  const store = new AutomationStore(database.db, repository)
  const created = store.create({
    name: 'Daily',
    prompt: 'Review',
    projectId: a.projectId!,
    agentId: a.id,
    schedule: '@daily',
    runContext: 'new_thread'
  })

  database.close()
  database = new CowooDatabase(join(directory, 'cowoo.db'))
  const reloadedSettings = new EngineSettingsStore(paths)
  const reloadedRepository = new ProjectRepository(
    database.db,
    paths,
    memoryStore,
    reloadedSettings
  )
  const reloadedStore = new AutomationStore(database.db, reloadedRepository)
  expect(reloadedRepository.getAgentById(a.id)?.reasoning).toEqual(low)
  expect(reloadedSettings.get('codex').defaultReasoning).toEqual(high)
  expect(reloadedStore.get(created.id)?.agentId).toBe(a.id)

  expect(reloadedRepository.updateAgentConfig(a.id, { name: 'Renamed' })?.reasoning).toEqual(low)
  expect(
    (await reloadedSettings.update('codex', { defaultModel: secondModel })).defaultReasoning
  ).toBeUndefined()
  expect(reloadedRepository.updateAgentConfig(a.id, { engine: 'claude' })?.reasoning).toBeNull()
})

it('restores the default before refresh for engine, Woo, agent and temporary turn settings', async () => {
  const { runner, paths, repository, engineSettingsStore, a, thread } = setup()
  writeFileSync(join(directory, 'config.toml'), '')
  const ultra = { model: firstModel, effort: 'ultra' }
  await ModelCatalogStore.forPaths(paths).set('codex', {
    catalog: {
      engine: 'codex',
      defaultModel: firstModel,
      models: [{ id: firstModel, label: firstModel, reasoningLevels: ['high', 'ultra'] }]
    },
    lastSyncedAt: Date.now(),
    fingerprint: engineModelSourceFingerprint(engineSettingsStore.get('codex'))
  })
  createDaemonModelSync({ paths, engineSettingsStore, broadcast: () => {} })
  await engineSettingsStore.update('codex', { defaultModel: null, defaultReasoning: ultra })
  const woo = await WooSettingsStore.open(paths)
  await woo.replace({ ...woo.get(), engine: 'codex', model: null, reasoning: ultra })
  expect((await WooSettingsStore.open(paths)).get().reasoning).toEqual(ultra)
  expect(repository.updateAgentConfig(a.id, { model: null, reasoning: ultra })).toMatchObject({
    model: null,
    reasoning: ultra
  })
  const adapter = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      markTurnReplied(runner, input)
      yield { type: 'turn_complete' }
    })
  try {
    for (const [index, reasoning] of [undefined, high].entries()) {
      runner.sendUserMessage({
        threadId: thread.id,
        targetAgentId: a.id,
        content: `<mention>@${a.name}<mention> Go ${index}`,
        reasoning
      })
      await vi.waitFor(() =>
        expect(adapter.mock.calls[index]?.[0]).toMatchObject(reasoning ?? ultra)
      )
      await vi.waitFor(() =>
        expect(runner.listThreadMessages(thread.id).some((m) => m.status === 'streaming')).toBe(
          false
        )
      )
    }
  } finally {
    runner.abortThread(thread.id)
  }
})
