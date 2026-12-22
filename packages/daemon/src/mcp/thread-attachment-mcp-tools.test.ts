import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths, threadAttachmentsDir } from '../paths/cowoo-paths.js'
import { COWOO_MCP_TOOL_NAMES } from './cowoo-mcp-contract.js'
import { ALWAYS_AUTO_APPROVE_COWOO_TOOLS, buildCowooMcpStdioSpecs } from './cowoo-mcp-launcher.js'
import { executeCowooMcpTool, listCowooMcpToolsForCaller } from './cowoo-mcp-tool-executor.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'

const fixtures: Array<{ root: string; database?: CowooDatabase }> = []

afterEach(async () => {
  for (const { root, database } of fixtures.splice(0)) {
    database?.close()
    await rm(root, { recursive: true, force: true })
  }
})

async function createFixture() {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-attach-mcp-'))
  const fixture: (typeof fixtures)[number] = { root }
  fixtures.push(fixture)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const cowooDb = new CowooDatabase(paths.dbFile)
  fixture.database = cowooDb
  const realRepo = await mkdtemp(join(root, 'repo-'))
  const repo = new ProjectRepository(cowooDb.db, paths)
  const project = repo.createProject({
    name: 'Demo',
    repoPaths: [realRepo],
    defaultWorkspaceMode: 'local'
  })
  const agent = repo.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'FE',
    engine: 'claude',
    model: null,
    config: {}
  })
  const thread = repo.createThread({ projectId: project.id, title: 'Attach' })
  const otherThread = repo.createThread({ projectId: project.id, title: 'Other' })
  const memoryStore = new AgentMemoryStore(paths)
  const caller = {
    projectId: project.id,
    threadId: thread.id,
    agentId: agent.id,
    sourceMessageId: 'msg-agent-1'
  }
  return { paths, cowooDb, repo, memoryStore, project, agent, thread, otherThread, caller }
}

async function seedAttachment(opts: {
  paths: ReturnType<typeof resolveCowooPaths>
  db: CowooDatabase['db']
  threadId: string
  attachmentId: string
  name: string
  content: string
  messageId?: string
  isText?: boolean
}) {
  const dir = threadAttachmentsDir(opts.paths, opts.threadId)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, opts.attachmentId), opts.content, { mode: 0o600 })
  const attachment = {
    id: opts.attachmentId,
    kind: 'file' as const,
    name: opts.name,
    mimeType: 'text/plain',
    size: Buffer.byteLength(opts.content),
    isText: opts.isText ?? true
  }
  opts.db
    .prepare(
      `INSERT INTO messages (id, thread_id, sender_type, content, attachments_json, created_at)
       VALUES (?, ?, 'user', '', ?, ?)`
    )
    .run(
      opts.messageId ?? `msg-${opts.attachmentId}`,
      opts.threadId,
      JSON.stringify([attachment]),
      Date.now()
    )
  return attachment
}

describe('thread-attachment MCP tools', () => {
  it('exposes tools only when the thread has attachments, and lists/reads/searches them', async () => {
    const { paths, cowooDb, memoryStore, caller, thread } = await createFixture()
    expect(
      listCowooMcpToolsForCaller(cowooDb.db, caller).some(
        (tool) => tool.name === COWOO_MCP_TOOL_NAMES.listThreadAttachments
      )
    ).toBe(false)

    const attachmentId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
    const content = ['alpha', 'beta error line', 'gamma', 'delta error again'].join('\n')
    await seedAttachment({
      paths,
      db: cowooDb.db,
      threadId: thread.id,
      attachmentId,
      name: 'log.txt',
      content
    })

    const names = listCowooMcpToolsForCaller(cowooDb.db, caller).map((tool) => tool.name)
    expect(names).toContain(COWOO_MCP_TOOL_NAMES.listThreadAttachments)
    expect(names).toContain(COWOO_MCP_TOOL_NAMES.readThreadAttachment)
    expect(names).toContain(COWOO_MCP_TOOL_NAMES.searchThreadAttachment)

    const listed = await executeCowooMcpTool(
      { db: cowooDb.db, paths, memoryStore },
      caller,
      COWOO_MCP_TOOL_NAMES.listThreadAttachments,
      {}
    )
    expect(listed.isError).toBeFalsy()
    const listPayload = JSON.parse(listed.content[0]!.text) as {
      attachments: Array<{ id: string; name: string }>
    }
    expect(listPayload.attachments).toHaveLength(1)
    expect(listPayload.attachments[0]).toMatchObject({ id: attachmentId, name: 'log.txt' })

    const read = await executeCowooMcpTool(
      { db: cowooDb.db, paths, memoryStore },
      caller,
      COWOO_MCP_TOOL_NAMES.readThreadAttachment,
      { attachment_id: attachmentId, start_line: 2, max_lines: 2 }
    )
    expect(read.isError).toBeFalsy()
    const readPayload = JSON.parse(read.content[0]!.text) as {
      content: string
      start_line: number
      end_line: number
      total_lines: number
      has_more: boolean
    }
    expect(readPayload.start_line).toBe(2)
    expect(readPayload.end_line).toBe(3)
    expect(readPayload.total_lines).toBe(4)
    expect(readPayload.content).toBe('beta error line\ngamma')
    expect(readPayload.has_more).toBe(true)

    const search = await executeCowooMcpTool(
      { db: cowooDb.db, paths, memoryStore },
      caller,
      COWOO_MCP_TOOL_NAMES.searchThreadAttachment,
      { attachment_id: attachmentId, query: 'error', max_matches: 10 }
    )
    expect(search.isError).toBeFalsy()
    const searchPayload = JSON.parse(search.content[0]!.text) as {
      matches: Array<{ line: number; text: string }>
    }
    expect(searchPayload.matches.map((m) => m.line)).toEqual([2, 4])
  })

  it('denies reading an attachment id that belongs to another thread', async () => {
    const { paths, cowooDb, memoryStore, caller, otherThread } = await createFixture()
    const attachmentId = 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee'
    await seedAttachment({
      paths,
      db: cowooDb.db,
      threadId: otherThread.id,
      attachmentId,
      name: 'secret.txt',
      content: 'top secret'
    })

    const result = await executeCowooMcpTool(
      { db: cowooDb.db, paths, memoryStore },
      caller,
      COWOO_MCP_TOOL_NAMES.readThreadAttachment,
      { attachment_id: attachmentId }
    )
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('not referenced')
  })

  it('marks only the three read-only attachment tools as alwaysAutoApproveTools on cowoo MCP', () => {
    const specs = buildCowooMcpStdioSpecs({
      url: 'http://127.0.0.1:4321',
      bearerToken: 'tok',
      projectId: 'p1',
      threadId: 't1',
      agentId: 'a1',
      sourceMessageId: 'm1',
      browserMcpEnabled: true
    })
    const cowooSpec = specs.find((spec) => spec.name === 'cowoo')
    const browserSpec = specs.find((spec) => spec.name === 'cowoo_browser')
    expect(cowooSpec?.alwaysAutoApproveTools).toEqual([...ALWAYS_AUTO_APPROVE_COWOO_TOOLS])
    expect(cowooSpec?.alwaysAutoApproveTools).not.toContain('handoff_to_agent')
    expect(browserSpec?.alwaysAutoApproveTools).toBeUndefined()
  })

  it('lists folder attachments with local path and guides agents away from read/search on folders', async () => {
    const { paths, cowooDb, memoryStore, caller, thread } = await createFixture()
    const folderId = 'cccccccc-bbbb-cccc-dddd-eeeeeeeeeeee'
    const folderAttachment = {
      id: folderId,
      kind: 'folder' as const,
      name: 'crash-logs',
      path: '/Users/alice/Downloads/crash-logs',
      entryCount: 4,
      entryCountTruncated: false
    }
    cowooDb.db
      .prepare(
        `INSERT INTO messages (id, thread_id, sender_type, content, attachments_json, created_at)
         VALUES (?, ?, 'user', '', ?, ?)`
      )
      .run('msg-folder-1', thread.id, JSON.stringify([folderAttachment]), Date.now())

    const listed = await executeCowooMcpTool(
      { db: cowooDb.db, paths, memoryStore },
      caller,
      COWOO_MCP_TOOL_NAMES.listThreadAttachments,
      {}
    )
    expect(listed.isError).toBeFalsy()
    const listPayload = JSON.parse(listed.content[0]!.text) as {
      attachments: Array<{ id: string; kind: string; path: string; name: string }>
    }
    expect(listPayload.attachments).toEqual([
      expect.objectContaining({
        id: folderId,
        kind: 'folder',
        name: 'crash-logs',
        path: '/Users/alice/Downloads/crash-logs'
      })
    ])

    const readRes = await executeCowooMcpTool(
      { db: cowooDb.db, paths, memoryStore },
      caller,
      COWOO_MCP_TOOL_NAMES.readThreadAttachment,
      { attachment_id: folderId }
    )
    expect(readRes.isError).toBe(true)
    const readErr = JSON.parse(readRes.content[0]!.text) as {
      kind: string
      path: string
      message: string
    }
    expect(readErr.kind).toBe('folder')
    expect(readErr.path).toBe('/Users/alice/Downloads/crash-logs')
    expect(readErr.message).toContain('local file/directory tools')

    const searchRes = await executeCowooMcpTool(
      { db: cowooDb.db, paths, memoryStore },
      caller,
      COWOO_MCP_TOOL_NAMES.searchThreadAttachment,
      { attachment_id: folderId, query: 'err' }
    )
    expect(searchRes.isError).toBe(true)
    expect(searchRes.content[0]!.text).toContain('/Users/alice/Downloads/crash-logs')
  })
})
