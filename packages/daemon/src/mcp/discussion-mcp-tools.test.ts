import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import {
  executeCowooMcpTool,
  listCowooMcpToolsForCaller,
  type CowooMcpCallerContext
} from './cowoo-mcp-tool-executor.js'
import { COWOO_MCP_TOOL_NAMES } from './cowoo-mcp-contract.js'
import { DISCUSSION_MCP_TOOL_NAMES } from './discussion-mcp-tools.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-discussion-mcp-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const cowooDb = new CowooDatabase(':memory:')
  const repo = new ProjectRepository(cowooDb.db, paths)
  const project = repo.createProject({
    name: 'Demo',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const alice = repo.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'Alice',
    engine: 'claude',
    model: null,
    config: {}
  })
  const bob = repo.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'Bob',
    engine: 'codex',
    model: null,
    config: {}
  })
  const carol = repo.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'Carol',
    engine: 'claude',
    model: null,
    config: {}
  })
  const taskThread = repo.createThread({ projectId: project.id, title: 'Task' })
  const directThread = repo.getOrCreateDirectThread(project.id, alice.id)!

  const aliceTurnId = 'turn-alice-1'
  const bobTurnId = 'turn-bob-1'
  const directTurnId = 'turn-direct-1'

  const insertAnchor = cowooDb.db.prepare(
    `INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, content, turn_anchor, status, created_at)
     VALUES (?, ?, 'agent', ?, '', 1, 'streaming', ?)`
  )
  insertAnchor.run(aliceTurnId, taskThread.id, alice.id, 1000)
  insertAnchor.run(bobTurnId, taskThread.id, bob.id, 1001)
  insertAnchor.run(directTurnId, directThread.id, alice.id, 1002)

  const memoryStore = new AgentMemoryStore(paths)
  const aliceCaller: CowooMcpCallerContext = {
    projectId: project.id,
    threadId: taskThread.id,
    agentId: alice.id,
    sourceMessageId: aliceTurnId
  }
  const bobCaller: CowooMcpCallerContext = {
    projectId: project.id,
    threadId: taskThread.id,
    agentId: bob.id,
    sourceMessageId: bobTurnId
  }
  const directCaller: CowooMcpCallerContext = {
    projectId: project.id,
    threadId: directThread.id,
    agentId: alice.id,
    sourceMessageId: directTurnId
  }

  return {
    cowooDb,
    repo,
    memoryStore,
    project,
    alice,
    bob,
    carol,
    taskThread,
    directThread,
    aliceCaller,
    bobCaller,
    directCaller
  }
}

describe('discussion MCP tools', () => {
  it('exposes discussion tools in task threads only and hides them in direct and native-group threads', () => {
    const { cowooDb, taskThread, aliceCaller, directCaller } = createFixture()
    try {
      const taskToolNames = listCowooMcpToolsForCaller(cowooDb.db, aliceCaller).map((t) => t.name)
      for (const name of Object.values(DISCUSSION_MCP_TOOL_NAMES)) {
        expect(taskToolNames).toContain(name)
      }

      const directToolNames = listCowooMcpToolsForCaller(cowooDb.db, directCaller).map(
        (t) => t.name
      )
      for (const name of Object.values(DISCUSSION_MCP_TOOL_NAMES)) {
        expect(directToolNames).not.toContain(name)
      }

      cowooDb.db.prepare('UPDATE threads SET hidden = 1 WHERE id = ?').run(taskThread.id)
      const hiddenToolNames = listCowooMcpToolsForCaller(cowooDb.db, aliceCaller).map((t) => t.name)
      for (const name of Object.values(DISCUSSION_MCP_TOOL_NAMES)) {
        expect(hiddenToolNames).not.toContain(name)
      }
    } finally {
      cowooDb.close()
    }
  })

  it('runs the full lifecycle (start -> send_to_peer -> read -> close) with idempotency and archival', async () => {
    const { cowooDb, memoryStore, repo, aliceCaller, bobCaller } = createFixture()
    const started = vi.fn()
    const added = vi.fn()
    const committed = vi.fn()
    const closed = vi.fn()
    const published = vi.fn()
    const onTurnAction = vi.fn()
    try {
      const deps = {
        db: cowooDb.db,
        memoryStore,
        repository: repo,
        onDiscussionStarted: started,
        onDiscussionMessageAdded: added,
        onDiscussionPeerMessageCommitted: committed,
        onDiscussionClosed: closed,
        onMessagePublished: published,
        onTurnAction
      }

      const startRes = await executeCowooMcpTool(
        deps,
        aliceCaller,
        DISCUSSION_MCP_TOOL_NAMES.startDiscussion,
        { topic: 'Plan v2 release', participants: ['Bob'] }
      )
      expect(startRes.isError).toBeFalsy()
      const startPayload = JSON.parse(startRes.content[0]!.text)
      expect(startPayload.created).toBe(true)
      expect(started).toHaveBeenCalledTimes(1)
      expect(published).toHaveBeenCalledTimes(1)
      expect(published.mock.calls[0]?.[0]?.discussionNotice).toEqual({
        kind: 'opened',
        discussionId: startPayload.discussion.id,
        topic: 'Plan v2 release',
        agentId: aliceCaller.agentId,
        agentName: 'Alice'
      })

      // Idempotent join if called again while open.
      const secondStart = await executeCowooMcpTool(
        deps,
        bobCaller,
        DISCUSSION_MCP_TOOL_NAMES.startDiscussion,
        { topic: 'Ignored duplicate topic' }
      )
      expect(JSON.parse(secondStart.content[0]!.text).created).toBe(false)

      // send_to_peer auto-adds Carol and deduplicates retries with the same invocationId.
      const peer1 = await executeCowooMcpTool(
        deps,
        aliceCaller,
        DISCUSSION_MCP_TOOL_NAMES.sendToPeer,
        { to_agent: 'Carol', message: 'Carol, please check docs.' },
        'call-peer-1'
      )
      const peer1Retry = await executeCowooMcpTool(
        deps,
        aliceCaller,
        DISCUSSION_MCP_TOOL_NAMES.sendToPeer,
        { to_agent: 'Carol', message: 'Carol, please check docs.' },
        'call-peer-1'
      )
      expect(JSON.parse(peer1.content[0]!.text).participants).toEqual(['Alice', 'Bob', 'Carol'])
      expect(JSON.parse(peer1Retry.content[0]!.text).message_id).toBe(
        JSON.parse(peer1.content[0]!.text).message_id
      )
      expect(added).toHaveBeenCalledTimes(1)
      expect(committed).toHaveBeenCalledTimes(1)

      // read_discussion returns the internal message.
      const readRes = await executeCowooMcpTool(
        deps,
        bobCaller,
        DISCUSSION_MCP_TOOL_NAMES.readDiscussion,
        {}
      )
      const readPayload = JSON.parse(readRes.content[0]!.text)
      expect(readPayload.messages).toHaveLength(1)
      expect(readPayload.messages[0].from_agent).toBe('Alice')
      expect(readPayload.messages[0].to_agent).toBe('Carol')

      // Any participant (Bob) can close atomically and publish the single summary.
      const closeRes = await executeCowooMcpTool(
        deps,
        bobCaller,
        DISCUSSION_MCP_TOOL_NAMES.closeDiscussion,
        { summary: 'Release plan approved by all.' }
      )
      const closePayload = JSON.parse(closeRes.content[0]!.text)
      expect(closePayload.closed).toBe(true)
      expect(closePayload.already_closed).toBe(false)
      expect(published).toHaveBeenCalledTimes(3)
      expect(published.mock.calls[1]?.[0]?.discussionNotice).toEqual({
        kind: 'closed',
        discussionId: startPayload.discussion.id,
        topic: 'Plan v2 release',
        agentId: bobCaller.agentId,
        agentName: 'Bob'
      })
      expect(published.mock.calls[2]?.[0]?.content).toBe('Release plan approved by all.')
      expect(closed).toHaveBeenCalledTimes(1)
      expect(onTurnAction.mock.calls).toEqual([
        [aliceCaller, 'send_to_peer'],
        [aliceCaller, 'send_to_peer'],
        [bobCaller, 'close_discussion']
      ])

      // Reading after close fails since no active discussion remains.
      const readAfterClose = await executeCowooMcpTool(
        deps,
        aliceCaller,
        DISCUSSION_MCP_TOOL_NAMES.readDiscussion,
        {}
      )
      expect(readAfterClose.isError).toBe(true)
    } finally {
      cowooDb.close()
    }
  })

  it('rejects discussion tools in direct chats and archived threads', async () => {
    const { cowooDb, memoryStore, repo, taskThread, aliceCaller, directCaller } = createFixture()
    try {
      const deps = { db: cowooDb.db, memoryStore, repository: repo }

      const directRes = await executeCowooMcpTool(
        deps,
        directCaller,
        DISCUSSION_MCP_TOOL_NAMES.startDiscussion,
        { topic: 'Not allowed' }
      )
      expect(directRes.isError).toBe(true)

      cowooDb.db
        .prepare("UPDATE threads SET status = 'archived', archived_at = 5000 WHERE id = ?")
        .run(taskThread.id)

      const archivedRes = await executeCowooMcpTool(
        deps,
        aliceCaller,
        DISCUSSION_MCP_TOOL_NAMES.startDiscussion,
        { topic: 'Archived thread' }
      )
      expect(archivedRes.isError).toBe(true)
    } finally {
      cowooDb.close()
    }
  })

  it('triggers onAgentPublicMessage only when send_message sets wait_for_human without a handoff', async () => {
    const { cowooDb, memoryStore, repo, taskThread, aliceCaller } = createFixture()
    const onAgentPublicMessage = vi.fn()
    const onTurnAction = vi.fn()
    try {
      const deps = {
        db: cowooDb.db,
        memoryStore,
        repository: repo,
        onAgentPublicMessage,
        onTurnAction
      }

      await executeCowooMcpTool(deps, aliceCaller, DISCUSSION_MCP_TOOL_NAMES.startDiscussion, {
        topic: 'Wait for human test',
        participants: ['Bob']
      })

      await executeCowooMcpTool(deps, aliceCaller, COWOO_MCP_TOOL_NAMES.sendMessage, {
        text: 'Progress update: checking codebase now.'
      })
      expect(onAgentPublicMessage).not.toHaveBeenCalled()

      await executeCowooMcpTool(deps, aliceCaller, COWOO_MCP_TOOL_NAMES.sendMessage, {
        text: '@Bob please check too.',
        wait_for_human: true
      })
      expect(onAgentPublicMessage).not.toHaveBeenCalled()

      await executeCowooMcpTool(deps, aliceCaller, COWOO_MCP_TOOL_NAMES.sendMessage, {
        text: 'Could you confirm whether to include legacy API routes?',
        wait_for_human: true
      })
      expect(onAgentPublicMessage).toHaveBeenCalledTimes(1)
      expect(onAgentPublicMessage).toHaveBeenCalledWith(taskThread.id, true)
      expect(onTurnAction).toHaveBeenCalledTimes(3)
      for (const call of onTurnAction.mock.calls) {
        expect(call).toEqual([aliceCaller, 'send_message'])
      }
    } finally {
      cowooDb.close()
    }
  })
})
