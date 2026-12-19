import { ClaudeSdkAdapter, type AgentTurnInput } from '@cowoo/agent-engine'
import type { DaemonWsEvent } from '@cowoo/shared'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { EngineSettingsStore } from '../../settings/engine-settings-store.js'
import { ThreadTurnRunner } from './thread-turn-runner.js'

const tempDirs: string[] = []

function markTurnReplied(runner: ThreadTurnRunner, input: AgentTurnInput) {
  const [threadId, agentId, sourceMessageId] = input.turnKey?.split(':') ?? []
  if (threadId && agentId && sourceMessageId)
    runner.recordTurnAction({ threadId, agentId, sourceMessageId }, 'send_message')
}

afterEach(() => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function createHarness() {
  const home = mkdtempSync(join(tmpdir(), 'cowoo-reaction-tracking-'))
  tempDirs.push(home)
  writeFileSync(
    join(home, 'engine-settings.json'),
    JSON.stringify({ claude: { executableOverride: process.execPath } })
  )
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
  const { manager, thread } = repository.createProjectWithManager({
    name: 'ReactionTest',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  return { runner, manager, thread, events }
}

describe('user message reaction turn tracking', () => {
  it('sets replyToMessageId on streaming turnAnchors for direct and queued turns', async () => {
    const gates: Array<ReturnType<typeof Promise.withResolvers<void>>> = []
    const { runner, manager, thread, events } = createHarness()
    vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* (input) {
      markTurnReplied(runner, input)
      const gate = Promise.withResolvers<void>()
      gates.push(gate)
      await gate.promise
      yield { type: 'message_delta', text: 'Done' }
    })
    try {
      const first = runner.sendUserMessage({
        threadId: thread.id,
        content: 'First message',
        targetAgentId: manager.id
      })
      expect(first.userMessage).not.toBeNull()
      expect(first.agentMessage?.turnAnchor).toBe(true)
      expect(first.agentMessage?.status).toBe('streaming')
      expect(first.agentMessage?.replyToMessageId).toBe(first.userMessage?.id)

      await vi.waitFor(() => expect(gates).toHaveLength(1))

      // Queue a second user message while the first turn is running.
      vi.spyOn(ClaudeSdkAdapter.prototype, 'steerTurn').mockResolvedValue('rejected')
      const second = runner.sendUserMessage({
        threadId: thread.id,
        content: 'Second message',
        targetAgentId: manager.id
      })
      expect(second.userMessage).not.toBeNull()
      expect(second.agentMessage).toBeNull()

      // Finish the first turn so the queued message starts.
      gates[0]!.resolve()
      await vi.waitFor(() => expect(gates).toHaveLength(2))

      const secondAnchor = events.find(
        (event): event is Extract<DaemonWsEvent, { kind: 'message_created' }> =>
          event.kind === 'message_created' &&
          event.message.turnAnchor === true &&
          event.message.id !== first.agentMessage?.id
      )?.message
      expect(secondAnchor?.status).toBe('streaming')
      expect(secondAnchor?.replyToMessageId).toBe(second.userMessage?.id)

      // Finish the second turn and verify both anchors settled out of streaming.
      gates[1]!.resolve()
      await vi.waitFor(() => {
        const persisted = runner.listThreadMessages(thread.id)
        const anchors = persisted.filter((m) => m.turnAnchor)
        expect(anchors).toHaveLength(2)
        expect(anchors.every((m) => m.status === 'done')).toBe(true)
      })
    } finally {
      for (const gate of gates) gate.resolve()
      await runner.stop()
    }
  })

  it('tracks accepted native steer message IDs on the live turn snapshot and clears them on settle', async () => {
    const firstGate = Promise.withResolvers<void>()
    const secondGate = Promise.withResolvers<void>()
    let started = false
    const { runner, manager, thread, events } = createHarness()
    vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* (input) {
      markTurnReplied(runner, input)
      started = true
      await firstGate.promise
      yield { type: 'tool_start', toolCallId: 'tool-1', name: 'Read', input: {} }
      await secondGate.promise
      yield { type: 'message_delta', text: 'Done' }
    })
    const steerAccepted = Promise.withResolvers<void>()
    vi.spyOn(ClaudeSdkAdapter.prototype, 'steerTurn').mockImplementation(async () => {
      steerAccepted.resolve()
      return 'accepted'
    })
    try {
      const first = runner.sendUserMessage({
        threadId: thread.id,
        content: 'First message',
        targetAgentId: manager.id
      })
      await vi.waitFor(() => expect(started).toBe(true))

      const steered = runner.sendUserMessage({
        threadId: thread.id,
        content: 'Steer update',
        targetAgentId: manager.id
      })
      await steerAccepted.promise

      await vi.waitFor(() => {
        const updated = events.find(
          (event): event is Extract<DaemonWsEvent, { kind: 'message_updated' }> =>
            event.kind === 'message_updated' &&
            event.message.id === first.agentMessage?.id &&
            Boolean(event.message.steeredMessageIds?.includes(steered.userMessage!.id))
        )
        expect(updated).toBeDefined()
      })

      // Emit an agent_event and ensure activeMessageSnapshot keeps steeredMessageIds.
      firstGate.resolve()
      await vi.waitFor(() =>
        expect(
          events.some(
            (event) =>
              event.kind === 'agent_event' &&
              event.messageId === first.agentMessage?.id &&
              event.event.type === 'tool_start'
          )
        ).toBe(true)
      )
      const activeSnapshot = runner.activeMessageSnapshot(first.agentMessage!)
      expect(activeSnapshot.steeredMessageIds).toContain(steered.userMessage!.id)

      // Finish turn and verify settled message clears steeredMessageIds.
      secondGate.resolve()
      await vi.waitFor(() => {
        const settled = events.find(
          (event): event is Extract<DaemonWsEvent, { kind: 'message_updated' }> =>
            event.kind === 'message_updated' &&
            event.message.id === first.agentMessage?.id &&
            event.message.status === 'done'
        )
        expect(settled).toBeDefined()
        expect(settled?.message.steeredMessageIds).toBeUndefined()
      })
    } finally {
      firstGate.resolve()
      secondGate.resolve()
      await runner.stop()
    }
  })
})
