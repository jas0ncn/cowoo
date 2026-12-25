import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
import { AgentMemoryImporter } from '../agents/agent-memory-importer.js'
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
import { agentRootDir, resolveCowooPaths } from '../paths/cowoo-paths.js'
import { UserProfileStore } from '../woo/user-profile-store.js'
import { getWooTurnContext } from '../woo/woo-turn-input.js'
import { MemoryStore } from './memory-store.js'
import { localOwner, MemoryReaderStore } from './memory-reader.js'
import {
  FileMemorySessionStateStore,
  InMemoryMemorySessionStateStore,
  type MemorySessionStateStore
} from './memory-session-policy.js'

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
  readonly stateStore?: MemorySessionStateStore
  readonly readerFactory?: (db: CowooDatabase['db'], now: () => number) => MemoryReaderStore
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
  const stateStore = options.stateStore ?? new FileMemorySessionStateStore(paths)
  let memory = new MemoryStore(database.db, now)
  let reader = options.readerFactory ? options.readerFactory(database.db, now) : memory
  let repository = new ProjectRepository(
    database.db,
    paths,
    new AgentMemoryStore(paths),
    undefined,
    stateStore
  )
  const makeDeps = (): ThreadTurnRunnerDeps => ({
    db: database.db,
    paths,
    repository,
    memoryStore: new AgentMemoryStore(paths),
    memoryReader: reader,
    memorySessionState: stateStore,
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
      reader = options.readerFactory ? options.readerFactory(database.db, now) : memory
      repository = new ProjectRepository(
        database.db,
        paths,
        new AgentMemoryStore(paths),
        undefined,
        stateStore
      )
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

class CountingReader extends MemoryReaderStore {
  readonly counts = { list: 0, search: 0, get: 0, stillVisible: 0 }

  override get(...args: Parameters<MemoryReaderStore['get']>) {
    this.counts.get++
    return super.get(...args)
  }

  override list(...args: Parameters<MemoryReaderStore['list']>) {
    this.counts.list++
    return super.list(...args)
  }

  override search(...args: Parameters<MemoryReaderStore['search']>) {
    this.counts.search++
    return super.search(...args)
  }

  override stillVisible(...args: Parameters<MemoryReaderStore['stillVisible']>) {
    this.counts.stillVisible++
    return super.stillVisible(...args)
  }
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

function setWooTone(db: CowooDatabase['db'], tone: 'warm' | 'direct' | 'playful') {
  db.prepare(
    `UPDATE woo_preferences SET preferences_json = json_set(preferences_json, '$.tone', ?),
      revision = revision + 1 WHERE id = 1`
  ).run(tone)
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
      setWooPreferences(world.db, 'PREF_STABLE')
      expect(privateNote.status).toBe('recorded')

      await startWoo(world, 'Summarize the launch plan')
      expect(captured['claude-sdk']).toHaveLength(1)
      const first = captured['claude-sdk'][0]!
      expect(first.resumeHandle).toBeUndefined()
      expect(first.systemContext).toContain('OWNER_PRIVATE_SENTINEL')
      expect(first.systemContext).toContain('PREF_STABLE')
      expect(first.systemContext).not.toContain('SHARED_PROFILE_SENTINEL')

      await startWoo(world, 'Summarize the launch plan')
      const resumed = captured['claude-sdk'][1]!
      expect(resumed.resumeHandle?.nativeSessionId).toBe('claude-session-1')

      setWooTone(world.db, 'direct')
      await startWoo(world, 'Summarize the launch plan')
      const changed = captured['claude-sdk'][2]!
      expect(changed.systemContext).toContain('Tone: direct')
      expect(changed.systemContext).not.toContain('Tone: warm')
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
      const threadExternal = world.repository.createThread({
        projectId: projectA.project.id,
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

      const external = await sendProject(world, threadExternal.id, worker, 'Review release', {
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

      await sendProject(world, threadExternal.id, worker, 'Review release', { provider: 'feishu' })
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

      insertMessageRow(
        world.db,
        createUserMessage(WOO_THREAD_ID, 'cowoo-chief', 'PRIVATE_OWNER_HISTORY', Date.now())
      )
      for (const internalTask of ['patrol', 'briefing', 'report'] as const) {
        for (const batch of ['first', 'second']) {
          await startWoo(world, batch + ' batch', { wooInternalReport: true, internalTask })
          const input = captured['claude-sdk'].at(-1)!
          expect(input.resumeHandle).toBeUndefined()
          expect(input.forkSession).toBeFalsy()
          expect(input.systemContext).not.toContain('WOO_OWNER_PREF_SENTINEL')
          expect(input.systemContext).not.toContain('USER_PRIVATE_SENTINEL')
          expect(input.systemContext).not.toContain('cowoo woo dispatch --stdin')
          expect(input.prompt).not.toContain('PRIVATE_OWNER_HISTORY')
          if (internalTask === 'briefing')
            expect(input.systemContext).not.toContain('cowoo woo list')
          else expect(input.systemContext).toContain('cowoo woo notify --stdin')
        }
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

  it('D3 blocks a branch created after forget before the parent turn and blocks branch after revocation', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const world = createWorld()
    attachWorld(world)
    try {
      const project = world.repository.createProjectWithManager({
        name: 'BranchReview',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const agent = world.repository.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: project.project.id,
          name: 'Branch Worker',
          engine: 'claude'
        })
      )
      const privateMemory = addAgentMemory(
        world,
        agent,
        project.project.id,
        'branch-private',
        'Private branch note',
        'BRANCH_FORGET_SECRET',
        { projectId: project.project.id }
      )
      const parent = world.repository.createThread({
        projectId: project.project.id,
        workspaceMode: 'local'
      })
      await sendProject(world, parent.id, agent, 'Review branch forget')
      const anchor = {
        ...createStreamingAgentMessage(parent.id, agent.id, Date.now()),
        status: 'done' as const,
        turnAnchor: false,
        content: 'Old answer BRANCH_FORGET_SECRET'
      }
      insertMessageRow(world.db, anchor)
      world.db
        .prepare(
          "UPDATE messages SET native_turn_id = 'turn-one', checkpoint_sid = 'claude-session-1', checkpoint_engine = 'claude' WHERE id = ?"
        )
        .run(anchor.id)
      world.memory.apply(
        { role: 'agent', agentId: agent.id, projectId: project.project.id },
        'branch-forget',
        { action: 'forget', id: privateMemory.id, revision: privateMemory.revision }
      )
      const branch = (await world.repository.branchThread(parent.id, anchor.id))!
      await sendProject(world, branch.id, agent, 'Review branch forget')
      const child = captured['claude-sdk'].at(-1)!
      expect(child.resumeHandle).toBeUndefined()
      expect(child.forkSession).toBeFalsy()
      expect(child.forkAt).toBeUndefined()
      expect(child.prompt).not.toContain('BRANCH_FORGET_SECRET')
      expect(child.systemContext).not.toContain('BRANCH_FORGET_SECRET')

      const shared = addUserMemory(
        world,
        'branch-shared',
        'Shared branch note',
        'BRANCH_REVOKE_SECRET',
        { projectId: project.project.id }
      )
      world.memory.apply({ role: 'desktop', subject: localOwner }, 'branch-grant', {
        action: 'grant',
        id: shared.id,
        revision: shared.revision,
        target: { audience: 'project', projectId: project.project.id }
      })
      const parentTwo = world.repository.createThread({
        projectId: project.project.id,
        workspaceMode: 'local'
      })
      await sendProject(world, parentTwo.id, agent, 'Review branch revoke')
      const parentSession = (
        world.db
          .prepare(
            'SELECT native_session_id FROM thread_agent_sessions WHERE thread_id = ? AND agent_id = ?'
          )
          .get(parentTwo.id, agent.id) as { native_session_id: string } | undefined
      )?.native_session_id
      expect(parentSession).toBeTruthy()
      const anchorTwo = {
        ...createStreamingAgentMessage(parentTwo.id, agent.id, Date.now()),
        status: 'done' as const,
        turnAnchor: false,
        content: 'Old answer BRANCH_REVOKE_SECRET'
      }
      insertMessageRow(world.db, anchorTwo)
      world.db
        .prepare(
          "UPDATE messages SET native_turn_id = 'turn-two', checkpoint_sid = ?, checkpoint_engine = 'claude' WHERE id = ?"
        )
        .run(parentSession, anchorTwo.id)
      const branchTwo = (await world.repository.branchThread(parentTwo.id, anchorTwo.id))!
      world.memory.apply({ role: 'desktop', subject: localOwner }, 'branch-revoke', {
        action: 'revoke',
        id: shared.id,
        revision: shared.revision + 1,
        target: { audience: 'project', projectId: project.project.id }
      })
      await sendProject(world, branchTwo.id, agent, 'Review branch revoke')
      const childTwo = captured['claude-sdk'].at(-1)!
      expect(childTwo.resumeHandle).toBeUndefined()
      expect(childTwo.forkSession).toBeFalsy()
      expect(childTwo.forkAt).toBeUndefined()
      expect(childTwo.prompt).not.toContain('BRANCH_REVOKE_SECRET')
      expect(childTwo.systemContext).not.toContain('BRANCH_REVOKE_SECRET')
    } finally {
      await world.close()
    }
  })

  it('D4 invalidates resumed Woo sessions when private about text is cleared but keeps ordinary tone edits', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const world = createWorld()
    attachWorld(world)
    try {
      await new UserProfileStore(world.db).write(
        { kind: 'owner' },
        '- kept preference\n- SHARED_PROFILE_KEEP\n'
      )
      setWooPreferences(world.db, 'ABOUT_REMOVAL_SECRET')
      await startWoo(world, 'Summarize the plan')
      const first = captured['claude-sdk'][0]!
      expect(first.systemContext).not.toContain('SHARED_PROFILE_KEEP')
      expect(first.systemContext).toContain('ABOUT_REMOVAL_SECRET')

      setWooTone(world.db, 'direct')
      await startWoo(world, 'Summarize the plan')
      const toneEdit = captured['claude-sdk'][1]!
      expect(toneEdit.resumeHandle?.nativeSessionId).toBe('claude-session-1')

      world.db
        .prepare(
          "UPDATE woo_preferences SET preferences_json = json_set(preferences_json, '$.about', ''), revision = revision + 1 WHERE id = 1"
        )
        .run()
      insertMessageRow(
        world.db,
        createUserMessage(WOO_THREAD_ID, 'cowoo-chief', 'Old ABOUT_REMOVAL_SECRET', Date.now())
      )
      await startWoo(world, 'Summarize the plan')
      const removed = captured['claude-sdk'][2]!
      expect(removed.resumeHandle).toBeUndefined()
      expect(removed.forkSession).toBeFalsy()
      expect(removed.prompt).not.toContain('ABOUT_REMOVAL_SECRET')
      expect(removed.systemContext).not.toContain('ABOUT_REMOVAL_SECRET')
      expect(removed.systemContext).not.toContain('SHARED_PROFILE_KEEP')
    } finally {
      await world.close()
    }
  })

  it('D4 blocks replay when private profile content is replaced', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const world = createWorld()
    attachWorld(world)
    try {
      await new UserProfileStore(world.db).write(
        { kind: 'owner' },
        '- kept preference\n- SHARED_LINE_REMOVAL_SECRET\n'
      )
      setWooPreferences(world.db, 'PRIVATE_BEFORE')
      await startWoo(world, 'Summarize the plan')
      const first = captured['claude-sdk'][0]!
      expect(first.systemContext).not.toContain('SHARED_LINE_REMOVAL_SECRET')

      setWooPreferences(world.db, 'ABOUT_KEEP')
      insertMessageRow(
        world.db,
        createUserMessage(WOO_THREAD_ID, 'cowoo-chief', 'Old PRIVATE_BEFORE', Date.now())
      )
      await startWoo(world, 'Summarize the plan')
      const removed = captured['claude-sdk'][1]!
      expect(removed.resumeHandle).toBeUndefined()
      expect(removed.forkSession).toBeFalsy()
      expect(removed.prompt).not.toContain('PRIVATE_BEFORE')
      expect(removed.systemContext).not.toContain('SHARED_LINE_REMOVAL_SECRET')
      expect(removed.systemContext).toContain('ABOUT_KEEP')
    } finally {
      await world.close()
    }
  })

  it('discards a project session after an owner withdraws a previously shared habit', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const world = createWorld()
    attachWorld(world)
    try {
      const projectId = world.repository.createProjectWithManager({
        name: 'Delivery',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      }).project.id
      const agent = world.repository.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId,
          name: 'Developer',
          engine: 'claude'
        })
      )
      const thread = world.repository.createThread({ projectId, workspaceMode: 'local' })
      setWooPreferences(world.db, 'PRIVATE_ABOUT')
      world.db.exec("INSERT INTO profile_choices VALUES('habit:small_commits','team',1)")
      await sendProject(world, thread.id, agent, 'Review release')
      const first = captured['claude-sdk'][0]!
      expect(first.systemContext).toContain('independently reviewable commits')
      expect(first.systemContext).not.toContain('PRIVATE_ABOUT')
      await sendProject(world, thread.id, agent, 'Check documentation')
      expect(captured['claude-sdk'][1]!.resumeHandle).toBeDefined()
      world.db.exec(
        "UPDATE profile_choices SET visibility='woo' WHERE subject='habit:small_commits'"
      )
      await sendProject(world, thread.id, agent, 'Check release')
      const next = captured['claude-sdk'][2]!
      expect(next.resumeHandle).toBeUndefined()
      expect(next.forkSession).toBeFalsy()
      expect(next.systemContext).not.toContain('independently reviewable commits')
    } finally {
      await world.close()
    }
  })

  it('D3 allows a safe unchanged fork and inherits parent exposures into the branch session', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const world = createWorld()
    attachWorld(world)
    try {
      const project = world.repository.createProjectWithManager({
        name: 'SafeFork',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const agent = world.repository.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: project.project.id,
          name: 'Safe Fork Worker',
          engine: 'claude'
        })
      )
      const note = addAgentMemory(
        world,
        agent,
        project.project.id,
        'safe-fork-note',
        'Safe fork release note',
        'SAFE_FORK_SECRET release',
        { projectId: project.project.id }
      )
      const parent = world.repository.createThread({
        projectId: project.project.id,
        workspaceMode: 'local'
      })
      await sendProject(world, parent.id, agent, 'Review release')
      const parentSession = (
        world.db
          .prepare(
            'SELECT native_session_id FROM thread_agent_sessions WHERE thread_id = ? AND agent_id = ?'
          )
          .get(parent.id, agent.id) as { native_session_id: string } | undefined
      )?.native_session_id
      expect(parentSession).toBe('claude-session-1')
      const anchor = {
        ...createStreamingAgentMessage(parent.id, agent.id, Date.now()),
        status: 'done' as const,
        turnAnchor: false,
        content: 'Safe old answer'
      }
      insertMessageRow(world.db, anchor)
      world.db
        .prepare(
          "UPDATE messages SET native_turn_id = 'turn-safe', checkpoint_sid = ?, checkpoint_engine = 'claude' WHERE id = ?"
        )
        .run(parentSession, anchor.id)
      const branch = (await world.repository.branchThread(parent.id, anchor.id))!
      await sendProject(world, branch.id, agent, 'Review release')
      const child = captured['claude-sdk'].at(-1)!
      expect(child.resumeHandle?.nativeSessionId).toBe('claude-session-1')
      expect(child.forkSession).toBe(true)
      expect(child.forkAt).toBe('turn-safe')
      expect(child.systemContext).toContain('SAFE_FORK_SECRET')

      world.memory.apply(
        { role: 'agent', agentId: agent.id, projectId: project.project.id },
        'safe-fork-forget',
        { action: 'forget', id: note.id, revision: note.revision }
      )
      await sendProject(world, branch.id, agent, 'Review release')
      const afterForget = captured['claude-sdk'].at(-1)!
      expect(afterForget.resumeHandle).toBeUndefined()
      expect(afterForget.forkSession).toBeFalsy()
      expect(afterForget.systemContext).not.toContain('SAFE_FORK_SECRET')
    } finally {
      await world.close()
    }
  })

  it('D1 accumulates exposures for Pi resumed turns without session_init and invalidates on forget', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const world = createWorld()
    attachWorld(world)
    try {
      const project = world.repository.createProjectWithManager({
        name: 'PiRecall',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const agent = world.repository.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: project.project.id,
          name: 'Pi Worker',
          engine: 'pi'
        })
      )
      const note = addAgentMemory(
        world,
        agent,
        project.project.id,
        'pi-note',
        'Pi release note',
        'PI_ACCUMULATED_SECRET release',
        { projectId: project.project.id }
      )
      const thread = world.repository.createThread({
        projectId: project.project.id,
        workspaceMode: 'local'
      })
      await sendProject(world, thread.id, agent, 'Review release')
      expect(captured['pi-rpc'].at(-1)?.systemContext).toContain('PI_ACCUMULATED_SECRET')
      await sendProject(world, thread.id, agent, 'Say hello')
      const resumed = captured['pi-rpc'].at(-1)!
      expect(resumed.resumeHandle?.nativeSessionId).toBe('pi-session-1')
      expect(resumed.systemContext).not.toContain('PI_ACCUMULATED_SECRET')

      world.memory.apply(
        { role: 'agent', agentId: agent.id, projectId: project.project.id },
        'pi-forget',
        { action: 'forget', id: note.id, revision: note.revision }
      )
      await sendProject(world, thread.id, agent, 'Say hello')
      const afterForget = captured['pi-rpc'].at(-1)!
      expect(afterForget.resumeHandle).toBeUndefined()
      expect(afterForget.forkSession).toBeFalsy()
      expect(afterForget.systemContext).not.toContain('PI_ACCUMULATED_SECRET')
      expect(afterForget.prompt).not.toContain('PI_ACCUMULATED_SECRET')
    } finally {
      await world.close()
    }
  })

  it('D5 selects a project context beyond the first 100 projects with bounded reader queries', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const stateStore = new InMemoryMemorySessionStateStore()
    let counting: CountingReader | undefined
    const world = createWorld(undefined, {
      stateStore,
      readerFactory: (db, now) => {
        counting = new CountingReader(db, now)
        return counting
      }
    })
    attachWorld(world)
    try {
      const beyond = 'project-beyond-100'
      const insertProject = world.db.prepare(
        `INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at)
         VALUES (?, ?, '[]', 'local', ?, ?)`
      )
      for (let index = 0; index < 120; index++) {
        insertProject.run(`project-${index}`, `Project ${index}`, 1, 1)
      }
      insertProject.run(beyond, 'Beyond', 1, 1)
      const note = addUserMemory(
        world,
        'beyond-note',
        'Beyond release checklist',
        'BEYOND_100_SECRET release',
        { projectId: beyond }
      )
      world.memory.apply({ role: 'desktop', subject: localOwner }, 'beyond-grant', {
        action: 'grant',
        id: note.id,
        revision: note.revision,
        target: { audience: 'project', projectId: beyond }
      })
      await startWoo(world, 'Review beyond release')
      const first = captured['claude-sdk'][0]!
      expect(first.systemContext).toContain('BEYOND_100_SECRET')
      const firstCounts = { ...counting!.counts }
      expect(firstCounts.list).toBe(0)
      expect(firstCounts.search).toBe(0)
      expect(firstCounts.get).toBe(1)
      expect(firstCounts.stillVisible).toBe(0)

      await startWoo(world, 'Review beyond release')
      const second = captured['claude-sdk'][1]!
      expect(second.resumeHandle?.nativeSessionId).toBe('claude-session-1')
      expect(second.systemContext).toContain('BEYOND_100_SECRET')
    } finally {
      await world.close()
    }
  })

  it('D8 selects an exact task match beyond 256 granted projects with bounded candidate queries', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const stateStore = new InMemoryMemorySessionStateStore()
    let counting: CountingReader | undefined
    const world = createWorld(undefined, {
      stateStore,
      readerFactory: (db, now) => {
        counting = new CountingReader(db, now)
        return counting
      }
    })
    attachWorld(world)
    try {
      const insertProject = world.db.prepare(
        `INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at)
         VALUES (?, ?, '[]', 'local', ?, ?)`
      )
      const projectIds = Array.from({ length: 270 }, (_, index) => {
        const id = `dense-project-${String(index).padStart(3, '0')}`
        insertProject.run(id, `Dense ${index}`, 1, 1)
        return id
      })
      for (const [index, projectId] of projectIds.entries()) {
        const note = addUserMemory(
          world,
          `dense-note-${index}`,
          `Dense filler ${index}`,
          `filler content ${index}`,
          { projectId }
        )
        world.memory.apply({ role: 'desktop', subject: localOwner }, `dense-grant-${index}`, {
          action: 'grant',
          id: note.id,
          revision: note.revision,
          target: { audience: 'project', projectId }
        })
      }
      const lastProject = projectIds.at(-1)!
      const exact = addUserMemory(
        world,
        'dense-exact',
        'EXACT_NEEDLE_TASK checklist',
        'EXACT_NEEDLE_TASK content',
        { projectId: lastProject }
      )
      world.memory.apply({ role: 'desktop', subject: localOwner }, 'dense-exact-grant', {
        action: 'grant',
        id: exact.id,
        revision: exact.revision,
        target: { audience: 'project', projectId: lastProject }
      })

      await startWoo(world, 'EXACT_NEEDLE_TASK')
      const first = captured['claude-sdk'].at(-1)!
      expect(first.systemContext).toContain('EXACT_NEEDLE_TASK')
      expect(first.systemContext).toContain(exact.id)
      const counts = { ...counting!.counts }
      expect(counts.list).toBe(0)
      expect(counts.search).toBe(0)
      expect(counts.get).toBe(1)
      expect(counts.stillVisible).toBe(0)

      await startWoo(world, 'EXACT_NEEDLE_TASK')
      expect(captured['claude-sdk'].at(-1)?.resumeHandle?.nativeSessionId).toBe('claude-session-1')
    } finally {
      await world.close()
    }
  }, 20000)

  it('D6 aborts before engine invocation when resumed session tracking fails and blocks stale branches', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const inner = new InMemoryMemorySessionStateStore()
    let failWrites = false
    const stateStore: MemorySessionStateStore = {
      read: (threadId, agentId) => inner.read(threadId, agentId),
      readState: (threadId, agentId) => inner.readState(threadId, agentId),
      write: async (threadId, agentId, state) => {
        if (failWrites) {
          throw new Error('disk full')
        }

        await inner.write(threadId, agentId, state)
      },
      copyBranchState: (source, destination) =>
        inner.copyBranchState?.(source, destination) ?? Promise.resolve()
    }
    const world = createWorld(undefined, { stateStore })
    attachWorld(world)
    try {
      const project = world.repository.createProjectWithManager({
        name: 'ResumeFailure',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const agent = world.repository.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: project.project.id,
          name: 'Resume Worker',
          engine: 'claude'
        })
      )
      addAgentMemory(
        world,
        agent,
        project.project.id,
        'resume-failure-note',
        'Release checklist note',
        'D6_FAILURE_SECRET release',
        { projectId: project.project.id }
      )
      const thread = world.repository.createThread({
        projectId: project.project.id,
        workspaceMode: 'local'
      })
      await sendProject(world, thread.id, agent, 'Say hello')
      expect(captured['claude-sdk']).toHaveLength(1)
      expect(captured['claude-sdk'][0]!.resumeHandle).toBeUndefined()
      failWrites = true
      const failed = world.runner.sendUserMessage({
        threadId: thread.id,
        targetAgentId: agent.id,
        content: `<mention>@${agent.name}</mention> Review release`
      }).agentMessage!
      await vi.waitFor(() => {
        const message = world.runner
          .listThreadMessages(thread.id)
          .find((item) => item.id === failed.id)
        expect(message?.status).toBe('error')
      })
      expect(captured['claude-sdk']).toHaveLength(1)

      const anchor = {
        ...createStreamingAgentMessage(thread.id, agent.id, Date.now()),
        status: 'done' as const,
        turnAnchor: false,
        content: 'Old answer D6_FAILURE_SECRET'
      }
      insertMessageRow(world.db, anchor)
      world.db
        .prepare(
          "UPDATE messages SET native_turn_id = 'd6-turn', checkpoint_sid = 'claude-session-1', checkpoint_engine = 'claude' WHERE id = ?"
        )
        .run(anchor.id)
      const branch = (await world.repository.branchThread(thread.id, anchor.id))!
      failWrites = false
      await sendProject(world, branch.id, agent, 'Say hello')
      const child = captured['claude-sdk'].at(-1)!
      expect(child.resumeHandle).toBeUndefined()
      expect(child.forkSession).toBeFalsy()
      expect(child.forkAt).toBeUndefined()
      expect(child.systemContext).not.toContain('D6_FAILURE_SECRET')

      await sendProject(world, thread.id, agent, 'Say hello')
      const recovered = captured['claude-sdk'].at(-1)!
      expect(recovered.resumeHandle).toBeUndefined()
      expect(recovered.forkSession).toBeFalsy()
      expect(recovered.systemContext).not.toContain('D6_FAILURE_SECRET')
      const recoveredSession = (
        world.db
          .prepare(
            'SELECT native_session_id FROM thread_agent_sessions WHERE thread_id = ? AND agent_id = ?'
          )
          .get(thread.id, agent.id) as { native_session_id: string } | undefined
      )?.native_session_id
      expect(recoveredSession).toBeTruthy()
      expect(recoveredSession).not.toBe('claude-session-1')

      await sendProject(world, thread.id, agent, 'Say hello')
      expect(captured['claude-sdk'].at(-1)?.resumeHandle?.nativeSessionId).toBe(recoveredSession)
    } finally {
      await world.close()
    }
  }, 20000)

  it('D exposes an imported pinned legacy MEMORY.md index through the B SQLite facade', async () => {
    const { captured, attachWorld } = installFakeEngines()
    const world = createWorld()
    attachWorld(world)
    try {
      const project = world.repository.createProjectWithManager({
        name: 'ImportedIndex',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const agent = world.repository.createAgent(
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: project.project.id,
          name: 'Memory Worker',
          engine: 'claude'
        })
      )
      const memoryDir = join(
        agentRootDir(world.paths, 'project', agent.id, project.project.id),
        'memory'
      )
      mkdirSync(memoryDir, { recursive: true })
      writeFileSync(join(memoryDir, 'MEMORY.md'), '- IMPORTED_PINNED_SECRET release checklist\n')
      const report = await new AgentMemoryImporter({
        paths: world.paths,
        db: world.db,
        memoryStore: world.memory,
        now: () => world.now
      }).run()
      expect(report.imported).toBe(1)
      const facade = new AgentMemoryStore(world.paths, {
        db: world.db,
        memoryStore: world.memory,
        now: () => world.now
      })
      expect(await facade.readMemoryIndex(agent)).toContain('IMPORTED_PINNED_SECRET')
      const thread = world.repository.createThread({
        projectId: project.project.id,
        workspaceMode: 'local'
      })
      await sendProject(world, thread.id, agent, 'Say hello')
      const first = captured['claude-sdk'].at(-1)!
      expect(first.systemContext).toContain('IMPORTED_PINNED_SECRET')
      expect(first.prompt).toContain('Say hello')

      await sendProject(world, thread.id, agent, 'Say hello')
      expect(captured['claude-sdk'].at(-1)?.resumeHandle?.nativeSessionId).toBe('claude-session-1')

      expect(await facade.forgetMemoryIndex(agent)).toBe(true)
      await sendProject(world, thread.id, agent, 'Say hello')
      const afterForget = captured['claude-sdk'].at(-1)!
      expect(afterForget.resumeHandle).toBeUndefined()
      expect(afterForget.forkSession).toBeFalsy()
      expect(afterForget.systemContext).not.toContain('IMPORTED_PINNED_SECRET')
      expect(afterForget.prompt).not.toContain('IMPORTED_PINNED_SECRET')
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
