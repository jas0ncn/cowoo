import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { COWOO_MCP_TOOL_NAMES } from './cowoo-mcp-contract.js'
import {
  executeCowooMcpTool,
  listCowooMcpToolsForCaller,
  type CowooMcpCallerContext
} from './cowoo-mcp-tool-executor.js'

const fixtures: Array<{ root: string; database?: CowooDatabase }> = []

afterEach(() => {
  for (const { root, database } of fixtures.splice(0)) {
    database?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-work-awareness-'))
  const fixture: (typeof fixtures)[number] = { root }
  fixtures.push(fixture)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const cowooDb = new CowooDatabase(paths.dbFile)
  fixture.database = cowooDb
  const repo = new ProjectRepository(cowooDb.db, paths)
  const repoPath = mkdtempSync(join(root, 'repo-'))
  const project = repo.createProject({
    name: 'Work Awareness',
    repoPaths: [repoPath],
    defaultWorkspaceMode: 'local'
  })
  const fe = repo.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'FE',
    engine: 'claude',
    model: null,
    config: {}
  })
  const be = repo.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'BE',
    engine: 'codex',
    model: null,
    config: {}
  })
  const manager = repo.listProjectAgents(project.id).find((agent) => agent.scope === 'builtin')!

  const t1 = repo.createThread({ projectId: project.id, title: 'Login fix' })
  const t2 = repo.createThread({ projectId: project.id, title: 'API work' })

  const userToFe = insertMessage(cowooDb.db, {
    threadId: t1.id,
    senderType: 'user',
    senderAgentId: null,
    targetAgentId: fe.id,
    content: 'Please fix the login redirect.'
  })
  insertMessage(cowooDb.db, {
    threadId: t1.id,
    senderType: 'agent',
    senderAgentId: fe.id,
    targetAgentId: null,
    content: 'Fixed the redirect and updated tests.',
    status: 'done'
  })
  // A message addressed to BE in the same thread must not leak into FE's self view.
  insertMessage(cowooDb.db, {
    threadId: t1.id,
    senderType: 'user',
    senderAgentId: null,
    targetAgentId: be.id,
    content: 'BE: please review the API contract.'
  })
  insertMessage(cowooDb.db, {
    threadId: t2.id,
    senderType: 'agent',
    senderAgentId: be.id,
    targetAgentId: null,
    content: 'API endpoints are ready.',
    status: 'done'
  })

  insertHandoff(cowooDb.db, {
    threadId: t1.id,
    sourceMessageId: userToFe,
    fromAgentId: fe.id,
    toAgentId: be.id,
    title: 'Review API contract',
    content: 'Check the contract before merge.'
  })

  insertAttribution(cowooDb.db, {
    projectId: project.id,
    threadId: t1.id,
    agentId: fe.id,
    filePath: 'src/auth.ts'
  })

  const feCaller: CowooMcpCallerContext = {
    projectId: project.id,
    threadId: t1.id,
    agentId: fe.id,
    sourceMessageId: userToFe
  }
  const beCaller: CowooMcpCallerContext = { ...feCaller, agentId: be.id }
  const managerCaller: CowooMcpCallerContext = { ...feCaller, agentId: manager.id }

  return {
    cowooDb,
    repo,
    paths,
    root,
    project,
    fe,
    be,
    manager,
    t1,
    t2,
    feCaller,
    beCaller,
    managerCaller
  }
}

function insertMessage(
  db: CowooDatabase['db'],
  input: {
    threadId: string
    senderType: 'user' | 'agent'
    senderAgentId: string | null
    targetAgentId: string | null
    content: string
    status?: 'done' | 'streaming'
  }
): string {
  const id = randomUUID()
  db.prepare(
    `INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, target_agent_id, content, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.threadId,
    input.senderType,
    input.senderAgentId,
    input.targetAgentId,
    input.content,
    input.status ?? 'done',
    Date.now()
  )
  return id
}

function insertHandoff(
  db: CowooDatabase['db'],
  input: {
    threadId: string
    sourceMessageId: string
    fromAgentId: string
    toAgentId: string
    title: string
    content: string
  }
): void {
  db.prepare(
    `INSERT INTO handoff_events
      (id, thread_id, source_message_id, from_agent_id, to_agent_id, pair_key, title, content, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`
  ).run(
    randomUUID(),
    input.threadId,
    input.sourceMessageId,
    input.fromAgentId,
    input.toAgentId,
    `${input.fromAgentId}:${input.toAgentId}`,
    input.title,
    input.content,
    Date.now()
  )
}

function insertAttribution(
  db: CowooDatabase['db'],
  input: { projectId: string; threadId: string; agentId: string; filePath: string }
): void {
  db.prepare(
    `INSERT INTO git_change_attributions
      (id, project_id, repo_realpath, file_path, head_sha, author_kind, agent_id, thread_id, ranges_json, updated_at)
     VALUES (?, ?, ?, ?, 'sha', 'agent', ?, ?, '[]', ?)`
  ).run(
    randomUUID(),
    input.projectId,
    '/repo',
    input.filePath,
    input.agentId,
    input.threadId,
    Date.now()
  )
}

function parseJson(result: { content: ReadonlyArray<{ text: string }> }) {
  return JSON.parse(result.content[0]!.text)
}

describe('agent work awareness tools', () => {
  it('exposes self tools to everyone and coordinator tools only to the manager', () => {
    const { cowooDb, feCaller, managerCaller } = createFixture()
    const names = (caller: CowooMcpCallerContext) =>
      listCowooMcpToolsForCaller(cowooDb.db, caller).map((tool) => tool.name)

    expect(names(feCaller)).toContain(COWOO_MCP_TOOL_NAMES.listMyWork)
    expect(names(feCaller)).toContain(COWOO_MCP_TOOL_NAMES.readMyThreadWork)
    expect(names(feCaller)).not.toContain(COWOO_MCP_TOOL_NAMES.listProjectWork)
    expect(names(feCaller)).not.toContain(COWOO_MCP_TOOL_NAMES.readThreadMessages)

    expect(names(managerCaller)).toContain(COWOO_MCP_TOOL_NAMES.listProjectWork)
    expect(names(managerCaller)).toContain(COWOO_MCP_TOOL_NAMES.readThreadMessages)
  })

  it('lists only the caller work with open handoffs and changed files', async () => {
    const { cowooDb, feCaller, fe } = createFixture()
    const result = await executeCowooMcpTool(
      { db: cowooDb.db, memoryStore: null as never },
      feCaller,
      COWOO_MCP_TOOL_NAMES.listMyWork,
      {}
    )
    expect(result.isError).toBe(false)
    const body = parseJson(result)
    expect(body.returned_threads).toBe(1)
    const thread = body.threads[0]
    expect(thread.title).toBe('Login fix')
    expect(thread.my_completed_turns).toBeGreaterThanOrEqual(1)
    expect(thread.my_latest_text).toContain('Fixed the redirect')
    expect(thread.open_outgoing_handoffs).toBe(1)
    expect(thread.my_changed_files.count).toBe(1)
    expect(thread.my_changed_files.sample).toContain('src/auth.ts')
    expect(thread.thread_id).not.toBe(fe.id)
  })

  it('reads only the caller own messages, excluding those addressed to other agents', async () => {
    const { cowooDb, feCaller, t1 } = createFixture()
    const result = await executeCowooMcpTool(
      { db: cowooDb.db, memoryStore: null as never },
      feCaller,
      COWOO_MCP_TOOL_NAMES.readMyThreadWork,
      { thread_id: t1.id, mode: 'outline' }
    )
    expect(result.isError).toBe(false)
    expect(result.content[0]!.text).toContain('Please fix the login redirect.')
    expect(result.content[0]!.text).toContain('Fixed the redirect')
    expect(result.content[0]!.text).not.toContain('BE: please review')
  })

  it('rejects reading a thread the caller did not take part in', async () => {
    const { cowooDb, feCaller, t2 } = createFixture()
    const result = await executeCowooMcpTool(
      { db: cowooDb.db, memoryStore: null as never },
      feCaller,
      COWOO_MCP_TOOL_NAMES.readMyThreadWork,
      { thread_id: t2.id }
    )
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('not part of your work history')
  })

  it('denies project-wide inspection to non-managers', async () => {
    const { cowooDb, feCaller } = createFixture()
    const result = await executeCowooMcpTool(
      { db: cowooDb.db, memoryStore: null as never },
      feCaller,
      COWOO_MCP_TOOL_NAMES.listProjectWork,
      {}
    )
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('Only the current project coordinator')
  })

  it('lets the Lead read the public conversation in a project thread', async () => {
    const { cowooDb, managerCaller, t2, be } = createFixture()
    const listed = await executeCowooMcpTool(
      { db: cowooDb.db, memoryStore: null as never },
      managerCaller,
      COWOO_MCP_TOOL_NAMES.listProjectWork,
      { limit: 20 }
    )
    expect(listed.isError).toBe(false)
    const body = parseJson(listed)
    const titles = body.threads.map((thread: { title: string }) => thread.title)
    expect(titles).toContain('Login fix')
    expect(titles).toContain('API work')
    const login = body.threads.find((thread: { title: string }) => thread.title === 'Login fix')
    const participantIds = login.participants.map((p: { agent_id: string }) => p.agent_id)
    expect(participantIds).toContain(be.id)

    const anchor = randomUUID()
    cowooDb.db
      .prepare(`INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, content, status, created_at, turn_anchor)
      VALUES (?, ?, 'agent', ?, '', 'streaming', ?, 1)`)
      .run(anchor, managerCaller.threadId, managerCaller.agentId, Date.now())
    const insert = cowooDb.db
      .prepare(`INSERT INTO messages (id, thread_id, sender_type, content, status, created_at, steps_json)
      VALUES (?, ?, 'user', ?, 'done', ?, '[{"kind":"text","text":"private draft"}]')`)
    for (let n = 0; n < 9; n++) insert.run(randomUUID(), t2.id, `Extra ${n}`, Date.now() + 100)

    const read = (before?: string) =>
      executeCowooMcpTool(
        { db: cowooDb.db, memoryStore: null as never },
        { ...managerCaller, sourceMessageId: anchor },
        COWOO_MCP_TOOL_NAMES.readThreadMessages,
        { thread_id: t2.id, before }
      )
    const latest = await read()
    expect(latest.isError).not.toBe(true)
    const page = parseJson(latest)
    expect(page.messages.map(({ text }: { text: string }) => text)).toEqual(
      Array.from({ length: 8 }, (_, n) => `Extra ${n + 1}`)
    )
    const previous = await read(page.next_before)
    expect(previous.content[0]!.text).toContain('API endpoints are ready.')
    expect(previous.content[0]!.text).not.toContain('private draft')
  })

  it('keeps Lead reads inside the project boundary', async () => {
    const { cowooDb, repo, managerCaller, root } = createFixture()
    const otherRepo = mkdtempSync(join(root, 'other-repo-'))
    const otherProject = repo.createProject({
      name: 'Other Project',
      repoPaths: [otherRepo],
      defaultWorkspaceMode: 'local'
    })
    const otherThread = repo.createThread({ projectId: otherProject.id, title: 'Secret' })
    const result = await executeCowooMcpTool(
      { db: cowooDb.db, memoryStore: null as never },
      managerCaller,
      COWOO_MCP_TOOL_NAMES.readThreadMessages,
      { thread_id: otherThread.id }
    )
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('Thread is unavailable')
  })

  it('excludes archived task threads by default, includes them with include_archived, and keeps reads working', async () => {
    const { cowooDb, repo, feCaller, managerCaller, t1, t2 } = createFixture()
    const archived = repo.archiveTaskThread(t1.id)
    expect('thread' in archived).toBe(true)

    const myDefault = parseJson(
      await executeCowooMcpTool(
        { db: cowooDb.db, memoryStore: null as never },
        feCaller,
        COWOO_MCP_TOOL_NAMES.listMyWork,
        {}
      )
    )
    expect(myDefault.returned_threads).toBe(0)

    const myWithArchived = parseJson(
      await executeCowooMcpTool(
        { db: cowooDb.db, memoryStore: null as never },
        feCaller,
        COWOO_MCP_TOOL_NAMES.listMyWork,
        { include_archived: true }
      )
    )
    expect(myWithArchived.returned_threads).toBe(1)
    expect(myWithArchived.threads[0].thread_id).toBe(t1.id)
    expect(myWithArchived.threads[0].thread_status).toBe('archived')

    const projectDefault = parseJson(
      await executeCowooMcpTool(
        { db: cowooDb.db, memoryStore: null as never },
        managerCaller,
        COWOO_MCP_TOOL_NAMES.listProjectWork,
        { limit: 20 }
      )
    )
    const projectDefaultIds = projectDefault.threads.map((t: { thread_id: string }) => t.thread_id)
    expect(projectDefaultIds).toContain(t2.id)
    expect(projectDefaultIds).not.toContain(t1.id)

    const projectWithArchived = parseJson(
      await executeCowooMcpTool(
        { db: cowooDb.db, memoryStore: null as never },
        managerCaller,
        COWOO_MCP_TOOL_NAMES.listProjectWork,
        { include_archived: true, limit: 20 }
      )
    )
    const archivedEntry = projectWithArchived.threads.find(
      (t: { thread_id: string }) => t.thread_id === t1.id
    )
    expect(archivedEntry?.thread_status).toBe('archived')

    const myRead = await executeCowooMcpTool(
      { db: cowooDb.db, memoryStore: null as never },
      feCaller,
      COWOO_MCP_TOOL_NAMES.readMyThreadWork,
      { thread_id: t1.id, mode: 'outline' }
    )
    expect(myRead.isError).toBe(false)
    expect(myRead.content[0]!.text).toContain('Fixed the redirect')

    // Coordinator reading archived t1 from an active turn in t2 succeeds via read_thread_messages.
    const activeAnchor = randomUUID()
    cowooDb.db
      .prepare(`INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, content, status, created_at, turn_anchor)
      VALUES (?, ?, 'agent', ?, '', 'streaming', ?, 1)`)
      .run(activeAnchor, t2.id, managerCaller.agentId, Date.now())
    const coordRead = await executeCowooMcpTool(
      { db: cowooDb.db, memoryStore: null as never },
      { ...managerCaller, threadId: t2.id, sourceMessageId: activeAnchor },
      COWOO_MCP_TOOL_NAMES.readThreadMessages,
      { thread_id: t1.id }
    )
    expect(coordRead.isError).not.toBe(true)
    expect(coordRead.content[0]!.text).toContain('Fixed the redirect')

    // Defensively block publishing messages into an archived thread.
    const archivedAnchor = randomUUID()
    cowooDb.db
      .prepare(`INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, content, status, created_at, turn_anchor)
      VALUES (?, ?, 'agent', ?, '', 'streaming', ?, 1)`)
      .run(archivedAnchor, t1.id, feCaller.agentId, Date.now())
    const archivedSend = await executeCowooMcpTool(
      { db: cowooDb.db, memoryStore: null as never },
      { ...feCaller, sourceMessageId: archivedAnchor },
      COWOO_MCP_TOOL_NAMES.sendMessage,
      { text: 'Should be blocked' }
    )
    expect(archivedSend.isError).toBe(true)
    expect(archivedSend.content[0]!.text).toContain('Thread is archived.')
  })
})
