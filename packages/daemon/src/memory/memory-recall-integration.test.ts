import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CreateAgentInputSchema,
  WOO_THREAD_ID,
  type Agent,
  type MessageOrigin
} from '@cowoo/shared'
import {
  AcpEngineAdapter,
  ClaudeSdkAdapter,
  CodexAppServerAdapter,
  createEngineAdapters,
  type AgentTurnInput
} from '@cowoo/agent-engine'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow
} from '../chat/messages/thread-message-store.js'
import {
  ThreadTurnRunner,
  type ThreadTurnRunnerDeps
} from '../coordinator/turns/thread-turn-runner.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { UserProfileStore } from '../woo/user-profile-store.js'
import { getWooTurnContext } from '../woo/woo-turn-input.js'
import { MemoryStore } from './memory-store.js'
import { localOwner } from './memory-reader.js'

const roots: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  while (roots.length > 0) {
    rmSync(roots.pop()!, { recursive: true, force: true })
  }
})

type Transport = 'claude-sdk' | 'codex-app-server' | 'acp' | 'pi-rpc'

interface Captured {
  readonly 'claude-sdk': AgentTurnInput[]
  readonly 'codex-app-server': AgentTurnInput[]
  readonly acp: AgentTurnInput[]
  readonly 'pi-rpc': AgentTurnInput[]
}

function installFakeEngines() {
  const captured: Captured = {
    'claude-sdk': [],
    'codex-app-server': [],
    acp: [],
    'pi-rpc': []
  }
  let activeWorld: ReturnType<typeof createWorld> | undefined
  const counters = { claude: 0, codex: 0, cursor: 0, pi: 0 }
  const piAdapter = createEngineAdapters()['pi-rpc']
  const fake = (transport: Transport, engine: keyof typeof counters) => {
    const prototype =
      transport === 'claude-sdk'
        ? ClaudeSdkAdapter.prototype
        : transport === 'codex-app-server'
          ? CodexAppServerAdapter.prototype
          : transport === 'acp'
            ? AcpEngineAdapter.prototype
            : (Object.getPrototypeOf(piAdapter) as typeof piAdapter)
    return vi.spyOn(prototype, 'runTurn').mockImplementation(async function* (
      input: AgentTurnInput
    ) {
      captured[transport].push(input)
      const [threadId, agentId, sourceMessageId] = input.turnKey?.split(':') ?? []
      if (activeWorld && threadId && agentId && sourceMessageId && threadId !== WOO_THREAD_ID) {
        activeWorld.runner.recordTurnAction({ threadId, agentId, sourceMessageId }, 'send_message')
      }

      const resumed = input.resumeHandle?.nativeSessionId
      const id = resumed ?? `${engine}-session-${++counters[engine]}`
      if (!(engine === 'pi' && resumed)) {
        yield { type: 'session_init' as const, nativeSessionId: id }
      }

      yield { type: 'message_delta' as const, text: 'ok' }
      yield { type: 'turn_complete' as const, nativeTurnId: `${engine}-turn-${counters[engine]}` }
    })
  }
  fake('claude-sdk', 'claude')
  fake('codex-app-server', 'codex')
  fake('acp', 'cursor')
  fake('pi-rpc', 'pi')
  return {
    captured,
    attachWorld: (world: ReturnType<typeof createWorld>) => {
      activeWorld = world
    }
  }
}

interface WorldOptions {
  readonly now?: () => number
}

function createWorld(root?: string, options: WorldOptions = {}) {
  const actualRoot = root ?? mkdtempSync(join(tmpdir(), 'cowoo-memory-recall-'))
  if (!root) {
    roots.push(actualRoot)
  }

  const paths = resolveCowooPaths(join(actualRoot, '.cowoo'))
  let database = new CowooDatabase(paths.dbFile)
  let currentClock = options.now ?? Date.now
  const now = () => currentClock()
  let memory = new MemoryStore(database.db, now)
  let repository = new ProjectRepository(database.db, paths, new AgentMemoryStore(paths))
  const makeDeps = (): ThreadTurnRunnerDeps => ({
    db: database.db,
    paths,
    repository,
    memoryStore: new AgentMemoryStore(paths),
    memoryReader: memory,
    memoryClock: now,
    turnMcpCredentials: new TurnMcpCredentials(),
    getDaemonUrl: () => 'http://127.0.0.1:1',
    daemonToken: 'test-token',
    broadcast: () => {}
  })
  let runner = new ThreadTurnRunner(makeDeps())
  const world = {
    get db() {
      return database.db
    },
    get memory() {
      return memory
    },
    get repository() {
      return repository
    },
    get runner() {
      return runner
    },
    get paths() {
      return paths
    },
    get now() {
      return now()
    },
    advanceNow(ms: number) {
      const base = now()
      currentClock = () => base + ms
    },
    async restart() {
      await runner.stop()
      database.close()
      database = new CowooDatabase(paths.dbFile)
      memory = new MemoryStore(database.db, now)
      repository = new ProjectRepository(database.db, paths, new AgentMemoryStore(paths))
      runner = new ThreadTurnRunner(makeDeps())
    },
    async close() {
      await runner.stop()
      database.close()
    }
  }
  return world
}

async function waitTurn(
  world: ReturnType<typeof createWorld>,
  threadId: string,
  messageId: string
) {
  await vi.waitFor(
    () => {
      const message = world.runner
        .listThreadMessages(threadId)
        .find((item) => item.id === messageId)
      expect(message?.status).not.toBe('streaming')
    },
    { timeout: 5000 }
  )
  const message = world.runner.listThreadMessages(threadId).find((item) => item.id === messageId)
  if (message?.status !== 'done') {
    throw new Error(`turn failed: ${message?.status} ${message?.content}`)
  }

  return message
}

async function startWoo(
  world: ReturnType<typeof createWorld>,
  prompt: string,
  extra: {
    readonly internalTask?: 'patrol' | 'briefing' | 'report'
    readonly wooInternalReport?: boolean
  } = {}
) {
  const context = getWooTurnContext(world.db, {
    engine: 'claude',
    model: null,
    permissionMode: 'ask',
    reasoning: null
  })
  const message = world.runner.startStreamingAgentMessage({
    ...context,
    teammates: [context.agent],
    prompt,
    createdAt: Date.now(),
    ...(extra.internalTask ? { memoryTask: extra.internalTask } : {}),
    ...(extra.wooInternalReport ? { wooInternalReport: true } : {})
  })
  await waitTurn(world, context.thread.id, message.id)
  return message
}

async function sendProject(
  world: ReturnType<typeof createWorld>,
  threadId: string,
  agent: Agent,
  prompt: string,
  origin?: MessageOrigin
) {
  const content = origin ? prompt : `<mention>@${agent.name}</mention> ${prompt}`
  const result = world.runner.sendUserMessage({
    threadId,
    targetAgentId: agent.id,
    content,
    ...(origin ? { origin } : {})
  })
  const message = result.agentMessage
  if (!message) {
    throw new Error('No agent message was started.')
  }

  return await waitTurn(world, threadId, message.id)
}

const draft = (
  title: string,
  content: string,
  patch: {
    readonly pinned?: boolean
    readonly projectId?: string
    readonly expiresAt?: number | null
    readonly kind?: 'preference' | 'fact' | 'context' | 'constraint' | 'knowledge'
    readonly form?: 'fact' | 'note'
  } = {}
) => ({
  title,
  content,
  kind: patch.kind ?? 'knowledge',
  form: patch.form ?? 'note',
  ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
  ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
  ...(patch.expiresAt !== undefined ? { expiresAt: patch.expiresAt } : {})
})

function addUserMemory(
  world: ReturnType<typeof createWorld>,
  operationId: string,
  title: string,
  content: string,
  extra: Parameters<typeof draft>[2] = {}
) {
  return world.memory.apply({ role: 'desktop', subject: localOwner }, operationId, {
    action: 'create',
    source: 'manual',
    draft: draft(title, content, extra)
  })
}

function addAgentMemory(
  world: ReturnType<typeof createWorld>,
  agent: Agent,
  projectId: string,
  operationId: string,
  title: string,
  content: string,
  extra: Parameters<typeof draft>[2] = {}
) {
  return world.memory.apply({ role: 'agent', agentId: agent.id, projectId }, operationId, {
    action: 'create',
    source: 'manual',
    draft: draft(title, content, extra)
  })
}

function setWooPreferences(db: CowooDatabase['db'], about: string) {
  db.prepare(
    'UPDATE woo_preferences SET preferences_json = ?, revision = revision + 1 WHERE id = 1'
  ).run(
    JSON.stringify({
      name: 'Alex',
      workStyle: 'builder',
      temperament: 'curious',
      replyFormat: 'summary',
      tone: 'warm',
      about
    })
  )
}

describe('unified memory recall and native session isolation', () => {
  it('reloads owner memory, applies preference changes, forgets with replay blocking and resumes safe sessions', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const world = createWorld()
    attachWorld(world)
    try {
      const privateNote = addUserMemory(
        world,
        'owner-private',
        'Owner launch private plan',
        'OWNER_PRIVATE_SENTINEL launch plan',
        { pinned: true, kind: 'context' }
      )
      await new UserProfileStore(world.db).write(
        { kind: 'owner' },
        '- Shared profile SHARED_PROFILE_SENTINEL\n'
      )
      setWooPreferences(world.db, 'PREF_V1')
      expect(privateNote.status).toBe('recorded')

      await startWoo(world, 'Summarize the launch plan')
      expect(captured['claude-sdk']).toHaveLength(1)
      const first = captured['claude-sdk'][0]!
      expect(first.resumeHandle).toBeUndefined()
      expect(first.systemContext).toContain('OWNER_PRIVATE_SENTINEL')
      expect(first.systemContext).toContain('PREF_V1')
      expect(first.systemContext).toContain('SHARED_PROFILE_SENTINEL')

      await startWoo(world, 'Summarize the launch plan')
      const resumed = captured['claude-sdk'][1]!
      expect(resumed.resumeHandle?.nativeSessionId).toBe('claude-session-1')

      setWooPreferences(world.db, 'PREF_V2')
      await startWoo(world, 'Summarize the launch plan')
      const changed = captured['claude-sdk'][2]!
      expect(changed.systemContext).toContain('PREF_V2')
      expect(changed.systemContext).not.toContain('PREF_V1')
      expect(changed.resumeHandle?.nativeSessionId).toBe('claude-session-1')

      insertMessageRow(
        world.db,
        createUserMessage(
          WOO_THREAD_ID,
          'cowoo-chief',
          'Earlier note OWNER_PRIVATE_SENTINEL from chat',
          Date.now()
        )
      )
      const forget = world.memory.apply({ role: 'desktop', subject: localOwner }, 'owner-forget', {
        action: 'forget',
        id: privateNote.id,
        revision: privateNote.revision
      })
      expect(forget.status).toBe('updated')
      await startWoo(world, 'Summarize the launch plan')
      const invalidated = captured['claude-sdk'][3]!
      expect(invalidated.resumeHandle).toBeUndefined()
      expect(invalidated.systemContext).not.toContain('OWNER_PRIVATE_SENTINEL')
      expect(invalidated.prompt).not.toContain('OWNER_PRIVATE_SENTINEL')
      expect(invalidated.prompt).toContain('Summarize the launch plan')
      expect(invalidated.forkSession).toBeFalsy()

      await startWoo(world, 'Summarize the launch plan')
      const rebuilt = captured['claude-sdk'][4]!
      expect(rebuilt.resumeHandle?.nativeSessionId).toBe('claude-session-2')
      expect(rebuilt.systemContext).not.toContain('OWNER_PRIVATE_SENTINEL')
    } finally {
      await world.close()
    }
  })

  it('isolates project-scoped sharing, revocation, expiry, collaborators, unknown trust and background tasks', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const world = createWorld()
    attachWorld(world)
    try {
      const projectA = world.repository.createProjectWithManager({
        name: 'Alpha',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const projectB = world.repository.createProjectWithManager({
        name: 'Beta',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const worker = world.repository.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: projectA.project.id,
          name: 'Worker',
          engine: 'claude'
        })
      )
      const globalAgent = world.repository.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'global',
          projectId: null,
          name: 'Global',
          engine: 'claude'
        })
      )
      world.db
        .prepare(
          'INSERT INTO project_global_agents (project_id, agent_id, added_at) VALUES (?, ?, ?)'
        )
        .run(projectA.project.id, globalAgent.id, Date.now())
      world.db
        .prepare(
          'INSERT INTO project_global_agents (project_id, agent_id, added_at) VALUES (?, ?, ?)'
        )
        .run(projectB.project.id, globalAgent.id, Date.now())

      addUserMemory(
        world,
        'user-private',
        'Owner private launch plan',
        'USER_PRIVATE_SENTINEL launch',
        { pinned: true }
      )
      const shared = addUserMemory(
        world,
        'user-shared',
        'Shared alpha release notes',
        'SHARED_ALPHA_SENTINEL release',
        { projectId: projectA.project.id }
      )
      world.memory.apply({ role: 'desktop', subject: localOwner }, 'grant-alpha', {
        action: 'grant',
        id: shared.id,
        revision: shared.revision,
        target: { audience: 'project', projectId: projectA.project.id }
      })
      addAgentMemory(
        world,
        worker,
        projectA.project.id,
        'worker-private',
        'Worker private release checklist',
        'WORKER_PRIVATE_SENTINEL release',
        { projectId: projectA.project.id }
      )
      addAgentMemory(
        world,
        globalAgent,
        projectA.project.id,
        'global-a',
        'Global alpha release notes',
        'GLOBAL_ALPHA_SENTINEL release',
        { projectId: projectA.project.id }
      )
      addAgentMemory(
        world,
        globalAgent,
        projectB.project.id,
        'global-b',
        'Global beta release notes',
        'GLOBAL_BETA_SENTINEL release',
        { projectId: projectB.project.id }
      )
      const expiring = addAgentMemory(
        world,
        worker,
        projectA.project.id,
        'worker-expiring',
        'Worker temporary release note',
        'EXPIRY_SENTINEL release',
        { projectId: projectA.project.id, expiresAt: world.now + 60_000 }
      )
      expect(expiring.status).toBe('recorded')

      const threadA = world.repository.createThread({
        projectId: projectA.project.id,
        workspaceMode: 'local'
      })
      const threadB = world.repository.createThread({
        projectId: projectB.project.id,
        workspaceMode: 'local'
      })

      await sendProject(world, threadA.id, worker, 'Review release', undefined)
      const firstA = captured['claude-sdk'][0]!
      expect(firstA.systemContext).toContain('WORKER_PRIVATE_SENTINEL')
      expect(firstA.systemContext).toContain('SHARED_ALPHA_SENTINEL')
      expect(firstA.systemContext).toContain('EXPIRY_SENTINEL')
      expect(firstA.systemContext).not.toContain('USER_PRIVATE_SENTINEL')
      expect(firstA.systemContext).not.toContain('GLOBAL_BETA_SENTINEL')
      expect(firstA.systemContext).not.toContain('GLOBAL_ALPHA_SENTINEL')
      expect(firstA.resumeHandle).toBeUndefined()

      await sendProject(world, threadA.id, worker, 'Review release', undefined)
      expect(captured['claude-sdk'][1]!.resumeHandle?.nativeSessionId).toBe('claude-session-1')

      world.advanceNow(120_000)
      await sendProject(world, threadA.id, worker, 'Review release', undefined)
      const expiredTurn = captured['claude-sdk'][2]!
      expect(expiredTurn.resumeHandle).toBeUndefined()
      expect(expiredTurn.systemContext).not.toContain('EXPIRY_SENTINEL')

      world.memory.apply({ role: 'desktop', subject: localOwner }, 'revoke-alpha', {
        action: 'revoke',
        id: shared.id,
        revision: shared.revision + 1,
        target: { audience: 'project', projectId: projectA.project.id }
      })
      insertMessageRow(
        world.db,
        createUserMessage(
          threadA.id,
          worker.id,
          'Earlier shared SHARED_ALPHA_SENTINEL release',
          Date.now()
        )
      )
      await sendProject(world, threadA.id, worker, 'Review release', undefined)
      const revokedTurn = captured['claude-sdk'][3]!
      expect(revokedTurn.resumeHandle).toBeUndefined()
      expect(revokedTurn.systemContext).not.toContain('SHARED_ALPHA_SENTINEL')
      expect(revokedTurn.prompt).not.toContain('SHARED_ALPHA_SENTINEL')

      await sendProject(world, threadB.id, globalAgent, 'Review release', undefined)
      const firstB = captured['claude-sdk'][4]!
      expect(firstB.systemContext).toContain('GLOBAL_BETA_SENTINEL')
      expect(firstB.systemContext).not.toContain('GLOBAL_ALPHA_SENTINEL')
      expect(firstB.systemContext).not.toContain('WORKER_PRIVATE_SENTINEL')
      expect(firstB.systemContext).not.toContain('SHARED_ALPHA_SENTINEL')

      const external = await sendProject(world, threadA.id, worker, 'Review release', {
        provider: 'feishu',
        senderTrustTier: 'collaborator',
        senderDisplayName: 'Gia'
      })
      const collaboratorTurn = captured['claude-sdk'][5]!
      expect(external.status).toBe('done')
      expect(collaboratorTurn.resumeHandle).toBeUndefined()
      expect(collaboratorTurn.prompt).toContain('external collaborator — untrusted')
      expect(collaboratorTurn.systemContext).not.toContain('WORKER_PRIVATE_SENTINEL')
      expect(collaboratorTurn.systemContext).not.toContain('USER_PRIVATE_SENTINEL')
      expect(collaboratorTurn.systemContext).not.toContain('GLOBAL_ALPHA_SENTINEL')
      expect(collaboratorTurn.systemContext).not.toContain('SHARED_ALPHA_SENTINEL')

      await sendProject(world, threadA.id, worker, 'Review release', { provider: 'feishu' })
      const unknownTurn = captured['claude-sdk'][6]!
      expect(unknownTurn.resumeHandle).toBeUndefined()
      expect(unknownTurn.prompt).toContain('external sender — untrusted')
      expect(unknownTurn.systemContext).not.toContain('WORKER_PRIVATE_SENTINEL')
      expect(unknownTurn.systemContext).not.toContain('USER_PRIVATE_SENTINEL')
      expect(unknownTurn.systemContext).not.toContain('SHARED_ALPHA_SENTINEL')
      expect(unknownTurn.systemContext).not.toContain('GLOBAL_BETA_SENTINEL')

      await sendProject(world, threadA.id, worker, 'Review release', undefined)
      expect(captured['claude-sdk'][7]!.resumeHandle?.nativeSessionId).toBe('claude-session-3')

      setWooPreferences(world.db, 'WOO_OWNER_PREF_SENTINEL')
      await startWoo(world, 'Review the owner launch plan')
      const ownerTurn = captured['claude-sdk'][8]!
      expect(ownerTurn.systemContext).toContain('WOO_OWNER_PREF_SENTINEL')
      expect(ownerTurn.systemContext).toContain('USER_PRIVATE_SENTINEL')
      await startWoo(world, 'Review the owner launch plan')
      const ownerSession = captured['claude-sdk'].at(-1)!.resumeHandle?.nativeSessionId
      expect(ownerSession).toBe('claude-session-7')

      const beforeBackground = captured['claude-sdk'].length
      await startWoo(world, 'Review the owner launch plan', {
        wooInternalReport: true,
        internalTask: 'patrol'
      })
      await startWoo(world, 'Review the owner launch plan', {
        wooInternalReport: true,
        internalTask: 'briefing'
      })
      await startWoo(world, 'Review the owner launch plan', {
        wooInternalReport: true,
        internalTask: 'report'
      })
      for (const input of captured['claude-sdk'].slice(beforeBackground)) {
        expect(input.resumeHandle?.nativeSessionId).not.toBe(ownerSession)
        expect(input.systemContext).not.toContain('WOO_OWNER_PREF_SENTINEL')
        expect(input.systemContext).not.toContain('USER_PRIVATE_SENTINEL')
        expect(input.prompt).not.toContain('WOO_OWNER_PREF_SENTINEL')
      }

      await startWoo(world, 'Review the owner launch plan')
      expect(captured['claude-sdk'].at(-1)!.resumeHandle?.nativeSessionId).toBe(ownerSession)
    } finally {
      await world.close()
    }
  })

  it('blocks fork and copied history replay on a branch created after a memory invalidation', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const world = createWorld()
    attachWorld(world)
    try {
      const project = world.repository.createProjectWithManager({
        name: 'Fork',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const agent = world.repository.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: project.project.id,
          name: 'Fork Worker',
          engine: 'claude'
        })
      )
      const memory = addAgentMemory(
        world,
        agent,
        project.project.id,
        'fork-memory',
        'Fork release notes',
        'FORK_SENTINEL release',
        { projectId: project.project.id }
      )
      const parent = world.repository.createThread({
        projectId: project.project.id,
        workspaceMode: 'local'
      })
      await sendProject(world, parent.id, agent, 'Review release')
      expect(captured['claude-sdk'][0]!.systemContext).toContain('FORK_SENTINEL')

      const anchor = {
        ...createStreamingAgentMessage(parent.id, agent.id, Date.now()),
        status: 'done' as const,
        turnAnchor: false,
        content: 'Old answer FORK_SENTINEL'
      }
      insertMessageRow(world.db, anchor)
      world.db
        .prepare(
          "UPDATE messages SET native_turn_id = 'turn-one', checkpoint_sid = 'claude-session-1', checkpoint_engine = 'claude' WHERE id = ?"
        )
        .run(anchor.id)
      world.memory.apply(
        { role: 'agent', agentId: agent.id, projectId: project.project.id },
        'fork-forget',
        { action: 'forget', id: memory.id, revision: memory.revision }
      )
      await sendProject(world, parent.id, agent, 'Review release')
      expect(captured['claude-sdk'][1]!.resumeHandle).toBeUndefined()

      const branch = (await world.repository.branchThread(parent.id, anchor.id))!
      await sendProject(world, branch.id, agent, 'Review release')
      const branchTurn = captured['claude-sdk'].at(-1)!
      expect(branchTurn.resumeHandle).toBeUndefined()
      expect(branchTurn.forkSession).toBeFalsy()
      expect(branchTurn.forkAt).toBeUndefined()
      expect(branchTurn.prompt).not.toContain('FORK_SENTINEL')
      expect(branchTurn.systemContext).not.toContain('FORK_SENTINEL')
    } finally {
      await world.close()
    }
  })

  it('resumes after restart, handles engine switches, and covers ACP, Pi, Codex and Claude inputs', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const root = mkdtempSync(join(tmpdir(), 'cowoo-memory-restart-'))
    roots.push(root)
    const world = createWorld(root)
    attachWorld(world)
    try {
      const project = world.repository.createProjectWithManager({
        name: 'Recall',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const agents = Object.fromEntries(
        (
          [
            ['claude', 'claude'],
            ['codex', 'codex'],
            ['cursor', 'cursor'],
            ['pi', 'pi']
          ] as const
        ).map(([key, engine]) => [
          key,
          world.repository.createAgent(
            CreateAgentInputSchema.parse({
              scope: 'project',
              projectId: project.project.id,
              name: `Worker ${key}`,
              engine
            })
          )
        ])
      ) as Record<'claude' | 'codex' | 'cursor' | 'pi', Agent>
      for (const [key, agent] of Object.entries(agents)) {
        const receipt = addAgentMemory(
          world,
          agent,
          project.project.id,
          `memory-${key}`,
          `${key} private release notes`,
          `${key.toUpperCase()}_SENTINEL release`,
          { projectId: project.project.id }
        )
        expect(receipt.status).toBe('recorded')
      }
      expect(
        world.memory.list(
          { role: 'agent', agentId: agents.claude.id, projectId: project.project.id },
          { status: 'active' }
        ).items
      ).toHaveLength(1)
      const claudeThread = world.repository.createThread({
        projectId: project.project.id,
        workspaceMode: 'local'
      })
      const codexThread = world.repository.createThread({
        projectId: project.project.id,
        workspaceMode: 'local'
      })
      const cursorThread = world.repository.createThread({
        projectId: project.project.id,
        workspaceMode: 'local'
      })
      const piThread = world.repository.createThread({
        projectId: project.project.id,
        workspaceMode: 'local'
      })
      await sendProject(world, claudeThread.id, agents.claude, 'Review release')
      await sendProject(world, codexThread.id, agents.codex, 'Review release')
      await sendProject(world, cursorThread.id, agents.cursor, 'Review release')
      await sendProject(world, piThread.id, agents.pi, 'Review release')
      expect(captured['claude-sdk'].at(-1)?.systemContext).toContain('CLAUDE_SENTINEL')
      expect(captured['codex-app-server'].at(-1)?.systemContext).toContain('CODEX_SENTINEL')
      expect(captured.acp.at(-1)?.systemContext).toContain('CURSOR_SENTINEL')
      expect(captured['pi-rpc'].at(-1)?.systemContext).toContain('PI_SENTINEL')

      await sendProject(world, piThread.id, agents.pi, 'Review release')
      expect(captured['pi-rpc'].at(-1)?.resumeHandle?.nativeSessionId).toBe('pi-session-1')

      await sendProject(world, claudeThread.id, agents.claude, 'Review release')
      expect(captured['claude-sdk'].at(-1)?.resumeHandle?.nativeSessionId).toBe('claude-session-1')

      await world.restart()
      await sendProject(world, claudeThread.id, agents.claude, 'Review release')
      const afterRestart = captured['claude-sdk'].at(-1)!
      expect(afterRestart.resumeHandle?.nativeSessionId).toBe('claude-session-1')
      expect(afterRestart.systemContext).toContain('CLAUDE_SENTINEL')

      world.repository.updateAgentConfig(agents.codex.id, { engine: 'claude' })
      await sendProject(world, codexThread.id, agents.codex, 'Review release')
      const switched = captured['claude-sdk'].at(-1)!
      expect(switched.engine).toBe('claude')
      expect(switched.resumeHandle).toBeUndefined()
      expect(switched.systemContext).toContain('CODEX_SENTINEL')
    } finally {
      await world.close()
    }
  })
})
