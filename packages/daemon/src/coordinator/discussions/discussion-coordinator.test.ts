import { evaluateDiscussionPeerGuard } from './discussion-peer-guard.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent, DaemonWsEvent, Message, Project, Thread } from '@cowoo/shared'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { DiscussionCoordinator } from './discussion-coordinator.js'
import {
  approvePausedDiscussion,
  closeDiscussionAtomically,
  createOrJoinDiscussion,
  getActiveDiscussion,
  getDiscussionById,
  listDiscussionMessages,
  MAX_DISCUSSION_P2P_MESSAGES,
  recordPeerMessage
} from './discussion-store.js'

const tempDirs: string[] = []

afterEach(() => {
  vi.useRealTimers()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function setupFixture() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-discussion-coord-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const database = new CowooDatabase(':memory:')
  const repository = new ProjectRepository(database.db, paths)
  const project = repository.createProject({
    name: 'Discussion Coord Project',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const alice = repository.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'Alice',
    engine: 'claude',
    model: null,
    config: {}
  })
  const bob = repository.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'Bob',
    engine: 'codex',
    model: null,
    config: {}
  })
  const carol = repository.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'Carol',
    engine: 'claude',
    model: null,
    config: {}
  })
  const thread = repository.createThread({ projectId: project.id, title: 'Coord Thread' })
  const turnId = 'turn-anchor-1'
  database.db
    .prepare(
      `INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, content, turn_anchor, status, created_at)
       VALUES (?, ?, 'agent', ?, '', 1, 'streaming', 1000)`
    )
    .run(turnId, thread.id, alice.id)

  return { database, repository, project, thread, alice, bob, carol, turnId }
}

function createHarness(
  fixture: ReturnType<typeof setupFixture>,
  overrides?: {
    busyAgents?: Set<string>
    activeTurnsInThread?: boolean
    pendingInteractions?: boolean
    heartbeatDelayMs?: number
    maxHeartbeats?: number
  }
) {
  const events: DaemonWsEvent[] = []
  const startedTurns: Array<{
    readonly agent: Agent
    readonly prompt: string
    readonly project: Project
    readonly thread: Thread
    readonly relayId?: string
    readonly triggerMessageId?: string
  }> = []
  const busyAgents = overrides?.busyAgents ?? new Set<string>()
  let activeTurnsInThread = overrides?.activeTurnsInThread ?? false
  let pendingInteractions = overrides?.pendingInteractions ?? false

  const coordinator = new DiscussionCoordinator(
    {
      db: fixture.database.db,
      repository: fixture.repository,
      broadcast: (event) => events.push(event),
      resolveThreadAndProject: (threadId) => ({
        thread: fixture.repository.getThreadById(threadId)!,
        project: fixture.project
      }),
      hasActiveTurnsInThread: () => activeTurnsInThread || busyAgents.size > 0,
      hasPendingInteractions: () => pendingInteractions,
      isAgentBusy: (_threadId, agentId) => busyAgents.has(agentId),
      startAgentTurn: (params) => {
        startedTurns.push({
          agent: params.agent,
          prompt: params.prompt,
          project: params.project,
          thread: params.thread,
          relayId: params.relayId,
          triggerMessageId: params.triggerMessageId
        })
        const msg: Message = {
          id: `started-${startedTurns.length}`,
          threadId: params.thread.id,
          senderType: 'agent',
          senderAgentId: params.agent.id,
          targetAgentId: null,
          content: '',
          steps: [],
          status: 'streaming',
          turnAnchor: true,
          usage: null,
          createdAt: params.createdAt,
          completedAt: null
        }
        return msg
      }
    },
    {
      heartbeatDelayMs: overrides?.heartbeatDelayMs ?? 1000,
      maxHeartbeats: overrides?.maxHeartbeats ?? 3
    }
  )

  return {
    coordinator,
    events,
    startedTurns,
    busyAgents,
    setActiveTurnsInThread: (v: boolean) => {
      activeTurnsInThread = v
    },
    setPendingInteractions: (v: boolean) => {
      pendingInteractions = v
    }
  }
}

describe('DiscussionStore & DiscussionCoordinator', () => {
  it('auto-joins peer targets, queues when busy, and drains when agent becomes idle', () => {
    const fixture = setupFixture()
    try {
      const busy = new Set([fixture.bob.id])
      const { coordinator, startedTurns } = createHarness(fixture, { busyAgents: busy })

      const { discussion } = createOrJoinDiscussion(fixture.database.db, {
        threadId: fixture.thread.id,
        initiatorAgentId: fixture.alice.id,
        topic: 'Architecture review',
        participantAgentIds: [fixture.bob.id],
        now: 2000
      })

      const peer1 = recordPeerMessage(fixture.database.db, {
        discussionId: discussion.id,
        threadId: fixture.thread.id,
        fromAgentId: fixture.alice.id,
        toAgentId: fixture.bob.id,
        content: 'Please check the DB schema.',
        now: 2100
      })
      const peer2 = recordPeerMessage(fixture.database.db, {
        discussionId: discussion.id,
        threadId: fixture.thread.id,
        fromAgentId: fixture.alice.id,
        toAgentId: fixture.carol.id,
        content: 'Carol, join and review UI.',
        now: 2200
      })

      expect(peer2.discussion.participants.map((p) => p.agentId)).toEqual([
        fixture.alice.id,
        fixture.bob.id,
        fixture.carol.id
      ])
      expect(peer1.guarded).toBe(false)

      // Bob is busy, so draining skips Bob and dispatches Carol immediately.
      expect(coordinator.drainNextPeerMessage(fixture.thread.id)).toBe(true)
      expect(startedTurns.map((t) => t.agent.id)).toEqual([fixture.carol.id])
      expect(startedTurns[0]!.relayId).toMatch(new RegExp(`^discussion:${discussion.id}:`))
      expect(startedTurns[0]!.prompt).toContain('[Internal Discussion: "Architecture review"]')
      expect(startedTurns[0]!.prompt).toContain('Carol, join and review UI.')

      // Still busy for Bob.
      expect(coordinator.drainNextPeerMessage(fixture.thread.id)).toBe(false)

      // Once Bob becomes idle, queued message dispatches.
      busy.delete(fixture.bob.id)
      expect(coordinator.drainNextPeerMessage(fixture.thread.id)).toBe(true)
      expect(startedTurns.map((t) => t.agent.id)).toEqual([fixture.carol.id, fixture.bob.id])
    } finally {
      fixture.database.close()
    }
  })

  it('nudges a discussion-woken agent once when its turn ends without a reply tool', () => {
    const fixture = setupFixture()
    try {
      const { coordinator, startedTurns } = createHarness(fixture)
      const { discussion } = createOrJoinDiscussion(fixture.database.db, {
        threadId: fixture.thread.id,
        initiatorAgentId: fixture.alice.id,
        topic: 'No action fallback',
        participantAgentIds: [fixture.bob.id],
        now: 2000
      })
      recordPeerMessage(fixture.database.db, {
        discussionId: discussion.id,
        threadId: fixture.thread.id,
        fromAgentId: fixture.alice.id,
        toAgentId: fixture.bob.id,
        content: 'Please reply with your findings.',
        now: 2100
      })
      expect(coordinator.drainNextPeerMessage(fixture.thread.id)).toBe(true)
      expect(startedTurns).toHaveLength(1)
      expect(startedTurns[0]!.agent.id).toBe(fixture.bob.id)

      coordinator.onTurnFinished({
        messageId: 'started-1',
        threadId: fixture.thread.id,
        agentId: fixture.bob.id,
        status: 'done'
      })
      expect(startedTurns).toHaveLength(2)
      expect(startedTurns[1]!.agent.id).toBe(fixture.bob.id)
      expect(startedTurns[1]!.prompt).toContain('Internal Discussion Completion Check')
      expect(startedTurns[1]!.relayId).toContain(':noaction:started-1')

      // Finishing the fallback turn without tools must not start another fallback.
      coordinator.onTurnFinished({
        messageId: 'started-2',
        threadId: fixture.thread.id,
        agentId: fixture.bob.id,
        status: 'done'
      })
      expect(startedTurns).toHaveLength(2)
    } finally {
      fixture.database.close()
    }
  })

  it('nudges a user-woken turn once when it finishes without a communication tool', () => {
    const fixture = setupFixture()
    try {
      const { coordinator, startedTurns } = createHarness(fixture)
      const wake = {
        id: 'user-turn-1',
        threadId: fixture.thread.id,
        senderType: 'agent' as const,
        senderAgentId: fixture.bob.id,
        targetAgentId: null,
        content: '',
        steps: [],
        status: 'streaming' as const,
        turnAnchor: true,
        usage: null,
        createdAt: 1000,
        completedAt: null
      }
      coordinator.trackUserTurn(wake, 'user-message-1')
      coordinator.onTurnFinished({
        messageId: 'user-turn-1',
        threadId: fixture.thread.id,
        agentId: fixture.bob.id,
        status: 'done',
        communicationTools: new Set(['send_message'])
      })
      expect(startedTurns).toHaveLength(0)

      coordinator.trackUserTurn({ ...wake, id: 'user-turn-2' }, 'user-message-2')
      coordinator.onTurnFinished({
        messageId: 'user-turn-2',
        threadId: fixture.thread.id,
        agentId: fixture.bob.id,
        status: 'done'
      })
      expect(startedTurns).toHaveLength(1)
      expect(startedTurns[0]!.agent.id).toBe(fixture.bob.id)
      expect(startedTurns[0]!.prompt).toContain('[Turn Completion Check]')
      expect(startedTurns[0]!.triggerMessageId).toBe('user-message-2')
      expect(startedTurns[0]!.relayId).toMatch(/^turn-check:user-turn-2:/)
    } finally {
      fixture.database.close()
    }
  })

  it('skips the completion nudge for reply tools, failed turns, busy agents, or closed discussions', () => {
    const fixture = setupFixture()
    try {
      const { coordinator, startedTurns, busyAgents } = createHarness(fixture)
      const { discussion } = createOrJoinDiscussion(fixture.database.db, {
        threadId: fixture.thread.id,
        initiatorAgentId: fixture.alice.id,
        topic: 'Nudge suppression',
        participantAgentIds: [fixture.bob.id],
        now: 2000
      })
      const sendPeer = (now: number, content: string) =>
        recordPeerMessage(fixture.database.db, {
          discussionId: discussion.id,
          threadId: fixture.thread.id,
          fromAgentId: fixture.alice.id,
          toAgentId: fixture.bob.id,
          content,
          now
        })

      sendPeer(2100, 'Reply tool suppress check')
      expect(coordinator.drainNextPeerMessage(fixture.thread.id)).toBe(true)
      expect(startedTurns).toHaveLength(1)
      coordinator.onTurnFinished({
        messageId: 'started-1',
        threadId: fixture.thread.id,
        agentId: fixture.bob.id,
        status: 'done',
        communicationTools: new Set(['send_to_peer'])
      })
      expect(startedTurns).toHaveLength(1)

      sendPeer(2200, 'Aborted turn check')
      expect(coordinator.drainNextPeerMessage(fixture.thread.id)).toBe(true)
      expect(startedTurns).toHaveLength(2)
      coordinator.onTurnFinished({
        messageId: 'started-2',
        threadId: fixture.thread.id,
        agentId: fixture.bob.id,
        status: 'aborted'
      })
      expect(startedTurns).toHaveLength(2)

      sendPeer(2300, 'Busy agent check')
      expect(coordinator.drainNextPeerMessage(fixture.thread.id)).toBe(true)
      expect(startedTurns).toHaveLength(3)
      busyAgents.add(fixture.bob.id)
      coordinator.onTurnFinished({
        messageId: 'started-3',
        threadId: fixture.thread.id,
        agentId: fixture.bob.id,
        status: 'done'
      })
      busyAgents.delete(fixture.bob.id)
      expect(startedTurns).toHaveLength(3)

      sendPeer(2400, 'Closed discussion check')
      expect(coordinator.drainNextPeerMessage(fixture.thread.id)).toBe(true)
      expect(startedTurns).toHaveLength(4)
      closeDiscussionAtomically(fixture.database.db, {
        discussionId: discussion.id,
        threadId: fixture.thread.id,
        turnId: fixture.turnId,
        agentId: fixture.alice.id,
        summary: 'Closed before finish',
        roster: [fixture.alice, fixture.bob, fixture.carol],
        now: 3000
      })
      coordinator.onTurnFinished({
        messageId: 'started-4',
        threadId: fixture.thread.id,
        agentId: fixture.bob.id,
        status: 'done'
      })
      expect(startedTurns).toHaveLength(4)
    } finally {
      fixture.database.close()
    }
  })

  it('triggers sliding-window pair guard and 100-message cap, and resumes via approveDiscussion', () => {
    const fixture = setupFixture()
    try {
      const { coordinator, startedTurns } = createHarness(fixture)
      const { discussion } = createOrJoinDiscussion(fixture.database.db, {
        threadId: fixture.thread.id,
        initiatorAgentId: fixture.alice.id,
        topic: 'Guardrail check',
        participantAgentIds: [fixture.bob.id],
        now: 10_000
      })

      for (let i = 0; i < 10; i++) {
        const stepNow = 10_000 + i * 100
        const res = recordPeerMessage(fixture.database.db, {
          discussionId: discussion.id,
          threadId: fixture.thread.id,
          fromAgentId: i % 2 === 0 ? fixture.alice.id : fixture.bob.id,
          toAgentId: i % 2 === 0 ? fixture.bob.id : fixture.alice.id,
          content: `msg-${i}`,
          now: stepNow
        })
        expect(res.guarded).toBe(false)
        expect(coordinator.drainNextPeerMessage(fixture.thread.id, stepNow + 10)).toBe(true)
      }

      // 11th message within 1m for (Alice, Bob) trips sliding-window guard.
      const tripped = recordPeerMessage(fixture.database.db, {
        discussionId: discussion.id,
        threadId: fixture.thread.id,
        fromAgentId: fixture.alice.id,
        toAgentId: fixture.bob.id,
        content: 'msg-11-blocked',
        now: 11_000
      })
      expect(tripped.guarded).toBe(true)
      expect(tripped.discussion.status).toBe('paused_guard')
      expect(tripped.message.deliveryStatus).toBe('pending_confirm')
      expect(coordinator.drainNextPeerMessage(fixture.thread.id)).toBe(false)

      // Human approval resumes delivery.
      const resumed = coordinator.approveDiscussion(discussion.id)
      expect(resumed?.status).toBe('open')
      expect(startedTurns).toHaveLength(11)

      // Also verify 100-message per-discussion cap using a fresh discussion and Carol.
      closeDiscussionAtomically(fixture.database.db, {
        discussionId: discussion.id,
        threadId: fixture.thread.id,
        turnId: fixture.turnId,
        agentId: fixture.alice.id,
        summary: 'Done first',
        roster: [fixture.alice, fixture.bob, fixture.carol],
        now: 12_000
      })

      const second = createOrJoinDiscussion(fixture.database.db, {
        threadId: fixture.thread.id,
        initiatorAgentId: fixture.alice.id,
        topic: 'Cap check',
        participantAgentIds: [fixture.bob.id, fixture.carol.id],
        now: 20_000
      }).discussion

      expect(
        evaluateDiscussionPeerGuard(fixture.database.db, {
          threadId: fixture.thread.id,
          discussionId: second.id,
          fromAgentId: fixture.alice.id,
          toAgentId: fixture.bob.id,
          nowMs: 20000
        }).allowed
      ).toBe(false)
      // Insert 100 queued messages without dispatching (to avoid pair window firing first)
      for (let i = 0; i < MAX_DISCUSSION_P2P_MESSAGES; i++) {
        const res = recordPeerMessage(fixture.database.db, {
          discussionId: second.id,
          threadId: fixture.thread.id,
          fromAgentId: fixture.alice.id,
          toAgentId: fixture.carol.id,
          content: `cap-${i}`,
          now: 20_000 + i * 10
        })
        expect(res.guarded).toBe(false)
      }

      const overCap = recordPeerMessage(fixture.database.db, {
        discussionId: second.id,
        threadId: fixture.thread.id,
        fromAgentId: fixture.alice.id,
        toAgentId: fixture.bob.id,
        content: 'cap-101',
        now: 25_000
      })
      expect(overCap.guarded).toBe(true)
      expect(overCap.guardReason).toContain(
        `${MAX_DISCUSSION_P2P_MESSAGES}/${MAX_DISCUSSION_P2P_MESSAGES}`
      )

      // Human approval starts a fresh message budget instead of re-approving every message.
      expect(approvePausedDiscussion(fixture.database.db, second.id, 30_000)?.status).toBe('open')
      for (let i = 0; i < MAX_DISCUSSION_P2P_MESSAGES; i++) {
        const allowed = recordPeerMessage(fixture.database.db, {
          discussionId: second.id,
          threadId: fixture.thread.id,
          fromAgentId: fixture.alice.id,
          toAgentId: fixture.carol.id,
          content: `next-${i}`,
          now: 30_001 + i
        })
        expect(allowed.guarded).toBe(false)
      }
      const blockedAgain = recordPeerMessage(fixture.database.db, {
        discussionId: second.id,
        threadId: fixture.thread.id,
        fromAgentId: fixture.alice.id,
        toAgentId: fixture.bob.id,
        content: 'next-over-cap',
        now: 31_000
      })
      expect(blockedAgain.guarded).toBe(true)
      expect(blockedAgain.guardReason).toContain(
        `${MAX_DISCUSSION_P2P_MESSAGES}/${MAX_DISCUSSION_P2P_MESSAGES}`
      )
    } finally {
      fixture.database.close()
    }
  })

  it('closes atomically (first caller wins), publishes 1 summary, and archives peer messages', () => {
    const fixture = setupFixture()
    try {
      const { discussion } = createOrJoinDiscussion(fixture.database.db, {
        threadId: fixture.thread.id,
        initiatorAgentId: fixture.alice.id,
        topic: 'Atomic close',
        participantAgentIds: [fixture.bob.id],
        now: 2000
      })

      recordPeerMessage(fixture.database.db, {
        discussionId: discussion.id,
        threadId: fixture.thread.id,
        fromAgentId: fixture.alice.id,
        toAgentId: fixture.bob.id,
        content: 'Secret peer chatter',
        now: 2100
      })
      expect(listDiscussionMessages(fixture.database.db, discussion.id).messages).toHaveLength(1)

      const roster = [fixture.alice, fixture.bob, fixture.carol]
      const firstClose = closeDiscussionAtomically(fixture.database.db, {
        discussionId: discussion.id,
        threadId: fixture.thread.id,
        turnId: fixture.turnId,
        agentId: fixture.bob.id,
        summary: 'Final agreed solution.',
        roster,
        now: 3000
      })

      expect(firstClose.alreadyClosed).toBe(false)
      expect(firstClose.summaryMessage?.content).toBe('Final agreed solution.')
      expect(firstClose.discussion.status).toBe('closed')
      expect(firstClose.discussion.closedByAgentId).toBe(fixture.bob.id)
      expect(firstClose.discussion.summaryMessageId).toBe(firstClose.summaryMessage?.id)
      expect(listDiscussionMessages(fixture.database.db, discussion.id).messages).toMatchObject([
        { deliveryStatus: 'cancelled' }
      ])

      // Second concurrent caller gets alreadyClosed: true without emitting a duplicate summary.
      const secondClose = closeDiscussionAtomically(fixture.database.db, {
        discussionId: discussion.id,
        threadId: fixture.thread.id,
        turnId: fixture.turnId,
        agentId: fixture.alice.id,
        summary: 'Duplicate summary attempt.',
        roster,
        now: 3001
      })
      expect(secondClose.alreadyClosed).toBe(true)
      expect(secondClose.summaryMessage).toBeUndefined()

      const publicMessages = fixture.database.db
        .prepare(
          "SELECT content FROM messages WHERE thread_id = ? AND turn_anchor = 0 AND sender_type != 'system'"
        )
        .all(fixture.thread.id) as { content: string }[]
      expect(publicMessages).toEqual([{ content: 'Final agreed solution.' }])

      const systemNotices = fixture.database.db
        .prepare(
          "SELECT discussion_notice_json FROM messages WHERE thread_id = ? AND sender_type = 'system' ORDER BY created_at"
        )
        .all(fixture.thread.id) as { discussion_notice_json: string }[]
      expect(systemNotices.map((row) => JSON.parse(row.discussion_notice_json).kind)).toEqual([
        'opened',
        'closed'
      ])
      expect(getActiveDiscussion(fixture.database.db, fixture.thread.id)).toBeNull()
    } finally {
      fixture.database.close()
    }
  })

  it('schedules stall heartbeat after debounce, pauses when waiting for human or interactions, and caps at maxHeartbeats', () => {
    vi.useFakeTimers()
    const fixture = setupFixture()
    try {
      const { coordinator, startedTurns, setPendingInteractions } = createHarness(fixture, {
        heartbeatDelayMs: 5000,
        maxHeartbeats: 3
      })
      const { discussion } = createOrJoinDiscussion(fixture.database.db, {
        threadId: fixture.thread.id,
        initiatorAgentId: fixture.alice.id,
        topic: 'Heartbeat test',
        participantAgentIds: [fixture.bob.id],
        now: 1000
      })

      // Public message without wait_for_human does NOT enter waiting_for_human.
      coordinator.onAgentPublicMessage(fixture.thread.id, false)
      expect(getDiscussionById(fixture.database.db, discussion.id)?.waitingForHuman).toBe(false)

      // Waiting for human explicitly suppresses heartbeat.
      coordinator.onAgentPublicMessage(fixture.thread.id, true)
      coordinator.scheduleHeartbeatIfStalled(fixture.thread.id)
      vi.advanceTimersByTime(10_000)
      expect(startedTurns).toHaveLength(0)
      expect(getDiscussionById(fixture.database.db, discussion.id)?.waitingForHuman).toBe(true)

      // User message clears waiting_for_human, allowing heartbeat when stalled.
      coordinator.onUserMessage(fixture.thread.id)
      expect(getDiscussionById(fixture.database.db, discussion.id)?.waitingForHuman).toBe(false)

      // Pending interaction also suppresses heartbeat.
      setPendingInteractions(true)
      coordinator.scheduleHeartbeatIfStalled(fixture.thread.id)
      vi.advanceTimersByTime(10_000)
      expect(startedTurns).toHaveLength(0)

      setPendingInteractions(false)
      // Trigger 3 heartbeats up to maxHeartbeats, then verify 4th does not fire.
      for (let i = 1; i <= 3; i++) {
        coordinator.scheduleHeartbeatIfStalled(fixture.thread.id)
        vi.advanceTimersByTime(5000)
        expect(startedTurns).toHaveLength(i)
        expect(startedTurns[i - 1]!.agent.id).toBe(fixture.alice.id)
        expect(startedTurns[i - 1]!.prompt).toContain(`Discussion Heartbeat (${i}/3)`)
      }

      coordinator.scheduleHeartbeatIfStalled(fixture.thread.id)
      vi.advanceTimersByTime(10_000)
      expect(startedTurns).toHaveLength(3)

      // If initiator is archived, fallback picks another active participant (Bob).
      fixture.database.db
        .prepare('UPDATE agents SET archived_at = 9999 WHERE id = ?')
        .run(fixture.alice.id)
      coordinator.onUserMessage(fixture.thread.id) // resets heartbeat_count to 0
      coordinator.scheduleHeartbeatIfStalled(fixture.thread.id)
      vi.advanceTimersByTime(5000)
      expect(startedTurns).toHaveLength(4)
      expect(startedTurns[3]!.agent.id).toBe(fixture.bob.id)

      coordinator.stop()
    } finally {
      fixture.database.close()
    }
  })

  it('broadcasts a closed notice with null agentId on forceClose', () => {
    const fixture = setupFixture()
    try {
      const { coordinator, events } = createHarness(fixture)
      const { discussion } = createOrJoinDiscussion(fixture.database.db, {
        threadId: fixture.thread.id,
        initiatorAgentId: fixture.alice.id,
        initiatorAgentName: fixture.alice.name,
        topic: 'Force close test',
        participantAgentIds: [fixture.bob.id],
        now: 1000
      })

      const closed = coordinator.forceClose(discussion.id)
      expect(closed?.status).toBe('closed')
      const messageEvents = events.filter((event) => event.kind === 'message_created')
      expect(messageEvents).toHaveLength(1)
      expect(messageEvents[0]).toMatchObject({
        kind: 'message_created',
        message: {
          senderType: 'system',
          discussionNotice: {
            kind: 'closed',
            discussionId: discussion.id,
            topic: 'Force close test',
            agentId: null,
            agentName: null
          }
        }
      })
    } finally {
      fixture.database.close()
    }
  })

  it('clears waitingForHuman and resumes heartbeat when a discussion participant starts a turn', () => {
    vi.useFakeTimers()
    const fixture = setupFixture()
    try {
      const { coordinator, events, startedTurns } = createHarness(fixture, {
        heartbeatDelayMs: 5000,
        maxHeartbeats: 3
      })
      const { discussion } = createOrJoinDiscussion(fixture.database.db, {
        threadId: fixture.thread.id,
        initiatorAgentId: fixture.alice.id,
        topic: 'Resume heartbeat test',
        participantAgentIds: [fixture.bob.id],
        now: 1000
      })

      coordinator.onAgentPublicMessage(fixture.thread.id, true)
      expect(getDiscussionById(fixture.database.db, discussion.id)?.waitingForHuman).toBe(true)

      // A participant starting work clears waitingForHuman and emits discussion_updated.
      events.length = 0
      coordinator.onParticipantTurnStarted(fixture.thread.id, fixture.bob.id)
      expect(getDiscussionById(fixture.database.db, discussion.id)?.waitingForHuman).toBe(false)
      expect(
        events.some(
          (event) => event.kind === 'discussion_updated' && !event.discussion.waitingForHuman
        )
      ).toBe(true)

      // Heartbeat can now schedule and fire once turns become idle again.
      coordinator.scheduleHeartbeatIfStalled(fixture.thread.id)
      vi.advanceTimersByTime(5000)
      expect(startedTurns).toHaveLength(1)

      coordinator.stop()
    } finally {
      fixture.database.close()
    }
  })
})
