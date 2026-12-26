import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WOO_AGENT_ID } from '@cowoo/shared'
import { CowooDatabase } from '../db/cowoo-database.js'
import { resolveCowooPaths, type CowooPaths } from '../paths/cowoo-paths.js'
import { MemoryReaderStore } from '../memory/memory-reader.js'
import { MemoryStore } from '../memory/memory-store.js'
import { AgentMemoryStore } from './agent-memory-store.js'
import {
  AGENT_MEMORY_MAX_FILE_BYTES,
  AgentMemoryFileTooLargeError,
  readSafeAgentMemoryFile
} from './agent-memory-files.js'
import {
  AgentMemoryImporter,
  importLegacyAgentMemory,
  type AgentMemoryImportLogEvent
} from './agent-memory-importer.js'

const tempDirs: string[] = []
const openDbs: CowooDatabase[] = []

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

function setupImport() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-memory-import-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const database = new CowooDatabase(':memory:')
  openDbs.push(database)
  const db = database.db
  db.exec(`INSERT INTO projects(id,name,repos_json,created_at,updated_at,archived_at) VALUES
    ('p1','P1','[]',1,1,NULL),('p2','P2','[]',1,1,NULL);
    INSERT OR IGNORE INTO agents(id,scope,project_id,name,engine,transport,created_at,updated_at,archived_at) VALUES
    ('global','global',NULL,'Global','codex','codex-app-server',1,1,NULL),
    ('p1-agent','project','p1','P1 Agent','codex','codex-app-server',1,1,NULL),
    ('p2-archived','project','p2','P2 Archived','codex','codex-app-server',1,1,150),
    ('builtin','builtin','p1','Lead','codex','codex-app-server',1,1,NULL),
    ('${WOO_AGENT_ID}','global',NULL,'Woo','codex','codex-app-server',1,1,NULL);
    INSERT OR IGNORE INTO project_global_agents(project_id,agent_id,added_at) VALUES ('p1','global',1),('p2','global',1);`)
  const memoryStore = new MemoryStore(db)
  const store = new AgentMemoryStore(paths, { db, memoryStore })
  return { root, paths, db, memoryStore, store }
}

function agentMemoryDir(
  paths: CowooPaths,
  agent: { id: string; scope: 'global' | 'project' | 'builtin'; projectId: string | null }
): string {
  const dir =
    agent.scope === 'global'
      ? join(paths.globalAgentsDir, agent.id, 'memory')
      : join(paths.projectsDir, agent.projectId!, 'agents', agent.id, 'memory')
  mkdirSync(dir, { recursive: true })
  return dir
}

const globalAgent = { id: 'global', scope: 'global' as const, projectId: null }
const p1Agent = { id: 'p1-agent', scope: 'project' as const, projectId: 'p1' }
const p2Archived = { id: 'p2-archived', scope: 'project' as const, projectId: 'p2' }
const builtin = { id: 'builtin', scope: 'builtin' as const, projectId: 'p1' }
const wooAgent = { id: WOO_AGENT_ID, scope: 'global' as const, projectId: null }

describe('AgentMemoryImporter', () => {
  it('imports global, project, builtin and archived agents once without touching files', async () => {
    const { paths, db, store } = setupImport()
    const globalDir = agentMemoryDir(paths, globalAgent)
    const globalIndex = '# Global\r\n\r\n- [decisions](decisions)'
    writeFileSync(join(globalDir, 'MEMORY.md'), globalIndex)
    writeFileSync(join(globalDir, 'decisions.md'), '# Decisions\n- Unicode \u9879\u76ee')
    writeFileSync(join(globalDir, 'empty.md'), '')

    const p1Dir = agentMemoryDir(paths, p1Agent)
    writeFileSync(join(p1Dir, 'MEMORY.md'), '- [decisions](decisions)')
    writeFileSync(join(p1Dir, 'decisions.md'), 'p1 decisions')
    writeFileSync(join(p1Dir, 'notes.md'), 'See [link](https://example.com)\n')

    const p2Dir = agentMemoryDir(paths, p2Archived)
    writeFileSync(join(p2Dir, 'decisions.md'), 'p2 archived decisions')

    const builtinDir = agentMemoryDir(paths, builtin)
    writeFileSync(join(builtinDir, 'MEMORY.md'), 'builtin index')
    writeFileSync(join(builtinDir, 'pitfalls.md'), 'pitfall')

    const wooDir = agentMemoryDir(paths, wooAgent)
    writeFileSync(join(wooDir, 'MEMORY.md'), 'woo memory must not import')
    writeFileSync(join(wooDir, 'secret.md'), 'woo topic must not import')

    const logs: AgentMemoryImportLogEvent[] = []
    const importer = new AgentMemoryImporter({ paths, db, log: (entry) => logs.push(entry) })
    const report = await importer.run()

    expect(report).toEqual({
      agentsConsidered: 4,
      imported: 9,
      skipped: 0,
      missing: 1,
      rejected: 0,
      failed: 0,
      failures: []
    })
    expect(await store.readMemoryIndex(globalAgent)).toBe(globalIndex)
    expect(await store.readTopicMemory(globalAgent, 'decisions')).toBe(
      '# Decisions\n- Unicode \u9879\u76ee'
    )
    expect(await store.readTopicMemory(globalAgent, 'empty')).toBe('')
    expect(await store.listTopics(globalAgent)).toEqual(['decisions', 'empty'])
    expect(await store.readTopicMemory(p1Agent, 'decisions')).toBe('p1 decisions')
    expect(await store.readTopicMemory(p1Agent, 'notes')).toBe('See [link](https://example.com)\n')
    expect(await store.readTopicMemory(p2Archived, 'decisions')).toBe('p2 archived decisions')
    expect(await store.readMemoryIndex(builtin)).toBe('builtin index')
    expect(await store.readTopicMemory(builtin, 'pitfalls')).toBe('pitfall')
    expect(await store.readMemoryIndex(wooAgent)).toBe('')
    expect(await store.listTopics(wooAgent)).toEqual([])

    const indexRow = db
      .prepare(
        "SELECT json_extract(data,'$.pinned') AS pinned, json_extract(data,'$.key') AS key FROM memories WHERE owner_id='global' AND entry_key='index'"
      )
      .get() as { pinned: number; key: string }
    expect(indexRow).toEqual({ pinned: 1, key: 'index' })
    expect(
      db
        .prepare("SELECT count(*) AS n FROM memories WHERE json_extract(data,'$.ownerId')=?")
        .get(WOO_AGENT_ID)?.n
    ).toBe(0)
    expect(readFileSync(join(globalDir, 'MEMORY.md'), 'utf8')).toBe(globalIndex)
    expect(readFileSync(join(globalDir, 'decisions.md'), 'utf8')).toBe(
      '# Decisions\n- Unicode \u9879\u76ee'
    )
    expect(readFileSync(join(wooDir, 'MEMORY.md'), 'utf8')).toBe('woo memory must not import')
    expect(logs[0]).toEqual({ event: 'agent_memory_import_started', agents: 4 })
    expect(logs.at(-1)).toMatchObject({
      event: 'agent_memory_import_finished',
      agentsConsidered: 4,
      imported: 9
    })
    expect(JSON.stringify(logs)).not.toContain('Unicode')
    expect(JSON.stringify(logs)).not.toContain('woo memory')

    const second = await importLegacyAgentMemory({ paths, db })
    expect(second).toMatchObject({
      agentsConsidered: 4,
      imported: 0,
      skipped: 9,
      rejected: 0,
      failed: 0
    })
    expect(db.prepare('SELECT count(*) AS n FROM memories').get()?.n).toBe(9)
  })

  it('keeps checkpointed sources skipped after deletion or forget and preserves newer edits', async () => {
    const { paths, db, store } = setupImport()
    const dir = agentMemoryDir(paths, p1Agent)
    writeFileSync(join(dir, 'MEMORY.md'), 'index v1')
    writeFileSync(join(dir, 'notes.md'), 'notes v1')
    writeFileSync(join(dir, 'secret.md'), 'secret v1')
    await importLegacyAgentMemory({ paths, db })

    await store.writeTopicMemory(p1Agent, 'notes', 'edited in database')
    await store.deleteTopicMemory(p1Agent, 'secret')
    expect(await store.readTopicMemory(p1Agent, 'secret')).toBeNull()

    const rerun = await importLegacyAgentMemory({ paths, db })
    expect(rerun.imported).toBe(0)
    expect(rerun.skipped).toBe(3)
    expect(await store.readTopicMemory(p1Agent, 'notes')).toBe('edited in database')
    expect(await store.readTopicMemory(p1Agent, 'secret')).toBeNull()
    expect(await store.memoryEntryState(p1Agent, 'secret')).toBe('archived')

    await store.forgetTopicMemory(p1Agent, 'notes')
    const afterForget = await importLegacyAgentMemory({ paths, db })
    expect(afterForget.imported).toBe(0)
    expect(afterForget.skipped).toBe(3)
    expect(await store.readTopicMemory(p1Agent, 'notes')).toBeNull()
    expect(await store.memoryEntryState(p1Agent, 'notes')).toBe('forgotten')
  })

  it('reports unsafe and rejected files, retries only uncheckpointed failures', async () => {
    const { paths, db, store } = setupImport()
    const dir = agentMemoryDir(paths, p1Agent)
    const outside = join(paths.rootDir, 'outside.md')
    writeFileSync(outside, 'outside')
    writeFileSync(join(dir, 'MEMORY.md'), 'good index')
    writeFileSync(join(dir, 'safe.md'), 'safe topic')
    const hardlinkSource = join(paths.rootDir, 'hardlink-source.md')
    writeFileSync(hardlinkSource, 'hardlink source')
    linkSync(hardlinkSource, join(dir, 'hardlinked.md'))
    symlinkSync(outside, join(dir, 'linked.md'))

    const credentialDir = agentMemoryDir(paths, globalAgent)
    writeFileSync(join(credentialDir, 'MEMORY.md'), 'token: sk-abcdefghijklmnopqrstuv')
    writeFileSync(join(credentialDir, 'notes.md'), 'global notes')

    const first = await importLegacyAgentMemory({ paths, db })
    expect(first.imported).toBe(3)
    expect(first.rejected).toBe(3)
    expect(first.failed).toBe(0)
    expect(first.failures).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          agentId: 'p1-agent',
          source: 'topic:hardlinked',
          outcome: 'rejected',
          reason: 'unsafe_file'
        }),
        expect.objectContaining({
          agentId: 'p1-agent',
          source: 'topic:linked',
          outcome: 'rejected',
          reason: 'unsafe_file'
        }),
        expect.objectContaining({
          agentId: 'global',
          source: 'index',
          outcome: 'rejected',
          reason: 'invalid'
        })
      ])
    )
    expect(await store.readTopicMemory(p1Agent, 'hardlinked')).toBeNull()
    expect(await store.readTopicMemory(p1Agent, 'linked')).toBeNull()
    expect(await store.readTopicMemory(globalAgent, 'notes')).toBe('global notes')
    expect(await store.readMemoryIndex(globalAgent)).toBe('')

    unlinkSync(join(dir, 'hardlinked.md'))
    writeFileSync(join(dir, 'hardlinked.md'), 'hardlinked content')
    writeFileSync(join(credentialDir, 'MEMORY.md'), 'fixed index')
    const retried = await importLegacyAgentMemory({ paths, db })
    expect(retried.imported).toBe(2)
    expect(retried.skipped).toBe(3)
    expect(retried.rejected).toBe(1)
    expect(await store.readTopicMemory(p1Agent, 'hardlinked')).toBe('hardlinked content')
    expect(await store.readMemoryIndex(globalAgent)).toBe('fixed index')
  })

  it('reports unsafe directories and missing memory files without failing other agents', async () => {
    const { paths, db, store } = setupImport()
    const outside = join(paths.rootDir, 'escaped')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'notes.md'), 'escaped')
    const badAgentDir = join(paths.projectsDir, 'p1', 'agents', 'p1-agent')
    mkdirSync(badAgentDir, { recursive: true })
    symlinkSync(outside, join(badAgentDir, 'memory'))

    const globalDir = agentMemoryDir(paths, globalAgent)
    writeFileSync(join(globalDir, 'notes.md'), 'normal')

    const report = await importLegacyAgentMemory({ paths, db })
    expect(report.imported).toBe(1)
    expect(report.missing).toBe(1)
    expect(report.rejected).toBe(1)
    expect(report.failures).toEqual([
      {
        agentId: 'p1-agent',
        source: 'memory',
        outcome: 'rejected',
        reason: 'unsafe_directory'
      }
    ])
    expect(await store.readTopicMemory(globalAgent, 'notes')).toBe('normal')
    expect(
      db
        .prepare(
          "SELECT count(*) AS n FROM memories WHERE json_extract(data,'$.ownerId')='p1-agent'"
        )
        .get()?.n
    ).toBe(0)
  })

  it('never overwrites a newer existing record and does not checkpoint the source', async () => {
    const { paths, db, memoryStore, store } = setupImport()
    const dir = agentMemoryDir(paths, p1Agent)
    writeFileSync(join(dir, 'notes.md'), 'legacy content')
    await store.writeTopicMemory(p1Agent, 'notes', 'new database content')

    const report = await importLegacyAgentMemory({ paths, db, memoryStore })
    expect(report.imported).toBe(0)
    expect(report.rejected).toBe(1)
    expect(report.failures[0]).toMatchObject({
      agentId: 'p1-agent',
      source: 'topic:notes',
      reason: 'conflict'
    })
    expect(await store.readTopicMemory(p1Agent, 'notes')).toBe('new database content')
    expect(
      memoryStore.imported(
        { ownerType: 'agent', ownerId: 'p1-agent' },
        'legacy-agent-memory:topic:notes'
      )
    ).toBeNull()
  })

  it('keeps two project scopes separate from a global Agent shared by both projects', async () => {
    const { paths, db } = setupImport()
    const globalDir = agentMemoryDir(paths, globalAgent)
    const p1Dir = agentMemoryDir(paths, p1Agent)
    const p2Dir = agentMemoryDir(paths, p2Archived)
    writeFileSync(join(globalDir, 'decisions.md'), 'global decisions')
    writeFileSync(join(p1Dir, 'decisions.md'), 'p1 decisions')
    writeFileSync(join(p2Dir, 'decisions.md'), 'p2 decisions')

    const report = await importLegacyAgentMemory({ paths, db })
    expect(report.imported).toBe(3)
    const reader = new MemoryReaderStore(db)
    const globalIn1 = reader.list(
      { role: 'agent', agentId: 'global', projectId: 'p1' },
      { key: 'decisions' }
    )
    const globalIn2 = reader.list(
      { role: 'agent', agentId: 'global', projectId: 'p2' },
      { key: 'decisions' }
    )
    expect(globalIn1.items).toHaveLength(1)
    expect(globalIn2.items).toHaveLength(1)
    expect(globalIn1.items[0]?.content).toBe('global decisions')
    expect(db.prepare('SELECT count(*) AS n FROM memories').get()?.n).toBe(3)
    const p1 = reader.list(
      { role: 'desktop', subject: { ownerType: 'agent', ownerId: 'p1-agent' } },
      { key: 'decisions' }
    )
    const p2 = reader.list(
      { role: 'desktop', subject: { ownerType: 'agent', ownerId: 'p2-archived' } },
      { key: 'decisions' }
    )
    expect(p1.items[0]?.content).toBe('p1 decisions')
    expect(p2.items[0]?.content).toBe('p2 decisions')
  })

  it('keeps index.md separate from MEMORY.md checkpoints and reports collisions consistently', async () => {
    const { paths, db, memoryStore, store } = setupImport()
    const dir = agentMemoryDir(paths, p1Agent)
    writeFileSync(join(dir, 'index.md'), 'legacy index topic')
    const subject = { ownerType: 'agent' as const, ownerId: 'p1-agent' }
    const conflict = {
      agentId: 'p1-agent',
      source: 'topic:index',
      outcome: 'rejected',
      reason: 'conflict'
    }

    const alone = await importLegacyAgentMemory({ paths, db })
    expect(alone).toMatchObject({ imported: 0, missing: 1, rejected: 1 })
    expect(alone.failures).toEqual([conflict])
    expect(await store.readMemoryIndex(p1Agent)).toBe('')
    expect(await store.listTopics(p1Agent)).toEqual([])
    expect(memoryStore.imported(subject, 'legacy-agent-memory:topic:index')).toBeNull()

    const aloneAgain = await importLegacyAgentMemory({ paths, db })
    expect(aloneAgain).toMatchObject({ imported: 0, missing: 1, rejected: 1 })
    expect(aloneAgain.failures).toEqual([conflict])

    writeFileSync(join(dir, 'MEMORY.md'), 'real index')
    const both = await importLegacyAgentMemory({ paths, db })
    expect(both).toMatchObject({ imported: 1, missing: 0, skipped: 0, rejected: 1 })
    expect(both.failures).toEqual([conflict])
    expect(await store.readMemoryIndex(p1Agent)).toBe('real index')
    expect(await store.listTopics(p1Agent)).toEqual([])

    const bothAgain = await importLegacyAgentMemory({ paths, db })
    expect(bothAgain).toMatchObject({ imported: 0, skipped: 1, rejected: 1 })
    expect(bothAgain.failures).toEqual([conflict])
    expect(readFileSync(join(dir, 'index.md'), 'utf8')).toBe('legacy index topic')
    expect(readFileSync(join(dir, 'MEMORY.md'), 'utf8')).toBe('real index')
  })

  it('reports a late index.md after the MEMORY.md checkpoint without skipping it', async () => {
    const { paths, db, memoryStore, store } = setupImport()
    const dir = agentMemoryDir(paths, globalAgent)
    writeFileSync(join(dir, 'MEMORY.md'), 'global index')
    const first = await importLegacyAgentMemory({ paths, db })
    expect(first).toMatchObject({ imported: 1, rejected: 0 })

    writeFileSync(join(dir, 'index.md'), 'late legacy index topic')
    const second = await importLegacyAgentMemory({ paths, db })
    expect(second).toMatchObject({ imported: 0, skipped: 1, rejected: 1 })
    expect(second.failures).toEqual([
      {
        agentId: 'global',
        source: 'topic:index',
        outcome: 'rejected',
        reason: 'conflict'
      }
    ])
    expect(await store.readMemoryIndex(globalAgent)).toBe('global index')
    expect(
      memoryStore.imported(
        { ownerType: 'agent', ownerId: 'global' },
        'legacy-agent-memory:topic:index'
      )
    ).toBeNull()
  })

  it('enforces UTF-8 byte bounds during reads and rejects oversized legacy files without checkpointing', async () => {
    const { root, paths, db, memoryStore, store } = setupImport()
    const bounded = join(root, 'bounded.md')
    writeFileSync(bounded, 'éé')
    expect(await readSafeAgentMemoryFile(bounded, { maxBytes: 4 })).toBe('éé')
    await expect(readSafeAgentMemoryFile(bounded, { maxBytes: 3 })).rejects.toBeInstanceOf(
      AgentMemoryFileTooLargeError
    )
    writeFileSync(bounded, 'ééa')
    await expect(readSafeAgentMemoryFile(bounded, { maxBytes: 4 })).rejects.toBeInstanceOf(
      AgentMemoryFileTooLargeError
    )
    expect(await readSafeAgentMemoryFile(bounded, { maxBytes: 5 })).toBe('ééa')

    const dir = agentMemoryDir(paths, globalAgent)
    writeFileSync(join(dir, 'large.md'), Buffer.alloc(AGENT_MEMORY_MAX_FILE_BYTES + 1, 0x61))
    writeFileSync(join(dir, 'later.md'), 'later body')
    const first = await importLegacyAgentMemory({ paths, db })
    expect(first).toMatchObject({ imported: 1, missing: 1, rejected: 1, failed: 0 })
    expect(first.failures).toEqual([
      {
        agentId: 'global',
        source: 'topic:large',
        outcome: 'rejected',
        reason: 'too_large'
      }
    ])
    expect(await store.readTopicMemory(globalAgent, 'later')).toBe('later body')
    expect(await store.readTopicMemory(globalAgent, 'large')).toBeNull()
    expect(
      memoryStore.imported(
        { ownerType: 'agent', ownerId: 'global' },
        'legacy-agent-memory:topic:large'
      )
    ).toBeNull()

    writeFileSync(join(dir, 'large.md'), 'large now ok')
    const retry = await importLegacyAgentMemory({ paths, db })
    expect(retry).toMatchObject({ imported: 1, skipped: 1, rejected: 0 })
    expect(await store.readTopicMemory(globalAgent, 'large')).toBe('large now ok')
  })
})
