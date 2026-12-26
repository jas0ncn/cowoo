import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { agentRootDir, resolveCowooPaths, type CowooPaths } from '../paths/cowoo-paths.js'
import { AgentMemoryStore } from './agent-memory-store.js'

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

function makeRoot(prefix: string): { root: string; paths: CowooPaths } {
  const root = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(root)
  return { root, paths: resolveCowooPaths(root) }
}

function setupSqlite() {
  const { root, paths } = makeRoot('cowoo-agent-memory-sqlite-')
  const database = new CowooDatabase(':memory:')
  openDbs.push(database)
  const db = database.db
  db.exec(`INSERT INTO projects(id,name,repos_json,created_at,updated_at) VALUES
    ('p1','P1','[]',1,1),('p2','P2','[]',1,1);
    INSERT INTO agents(id,scope,project_id,name,engine,transport,created_at,updated_at) VALUES
    ('global','global',NULL,'Global','codex','codex-app-server',1,1),
    ('p1-agent','project','p1','P1 Agent','codex','codex-app-server',1,1),
    ('p2-agent','project','p2','P2 Agent','codex','codex-app-server',1,1);`)
  const store = new AgentMemoryStore(paths, { db })
  return {
    root,
    paths,
    db,
    store,
    global: { id: 'global', scope: 'global' as const, projectId: null },
    p1: { id: 'p1-agent', scope: 'project' as const, projectId: 'p1' },
    p2: { id: 'p2-agent', scope: 'project' as const, projectId: 'p2' }
  }
}

describe('AgentMemoryStore legacy file fallback', () => {
  it('preserves legacy identity content under the canonical filename', async () => {
    const { paths } = makeRoot('cowoo-identity-test-')
    const store = new AgentMemoryStore(paths)
    const agent = { id: 'agent', scope: 'project' as const, projectId: 'project' }
    const dir = agentRootDir(paths, agent.scope, agent.id, agent.projectId)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'identity.md'), 'legacy')
    expect(await store.readIdentity(agent)).toBe('legacy')
    await store.writeIdentity(agent, 'updated')
    expect(readdirSync(dir)).toEqual(['IDENTITY.md'])
    expect(await store.readIdentity(agent)).toBe('updated')
  })

  it('rejects linked agent and memory directories and skips linked topics', async () => {
    const { paths } = makeRoot('cowoo-memory-links-')
    const store = new AgentMemoryStore(paths)
    const agent = { id: 'a', scope: 'global' as const, projectId: null }
    const other = { ...agent, id: 'b' }
    await store.writeTopicMemory(other, 'notes', 'private')
    const otherDir = join(paths.globalAgentsDir, other.id)
    const dir = join(paths.globalAgentsDir, agent.id)
    mkdirSync(dir)
    const memory = join(dir, 'memory')
    symlinkSync(join(otherDir, 'memory'), memory, 'junction')
    await expect(store.readTopicMemory(agent, 'notes')).rejects.toThrow()
    await expect(store.writeTopicMemory(agent, 'notes', 'changed')).rejects.toThrow()
    await expect(store.deleteTopicMemory(agent, 'notes')).rejects.toThrow()
    await expect(store.listTopics(agent)).rejects.toThrow()
    expect(await store.readTopicMemory(other, 'notes')).toBe('private')
    symlinkSync(otherDir, join(paths.globalAgentsDir, 'alias'), 'junction')
    await expect(store.writeIdentity({ ...agent, id: 'alias' }, 'changed')).rejects.toThrow()
    if (process.platform !== 'win32') {
      symlinkSync(join(otherDir, 'memory', 'notes.md'), join(otherDir, 'memory', 'link.md'))
      await expect(store.readTopicMemory(other, 'link')).rejects.toThrow()
      expect(await store.listTopics(other)).toEqual(['notes'])
      linkSync(join(otherDir, 'memory', 'notes.md'), join(otherDir, 'IDENTITY.md'))
      await expect(store.readIdentity(other)).rejects.toThrow()
    }
  })

  it('protects the index on case-insensitive filesystems and validates agent ids', async () => {
    const { paths } = makeRoot('cowoo-memory-index-')
    const store = new AgentMemoryStore(paths)
    const agent = { id: 'a', scope: 'global' as const, projectId: null }
    await store.writeMemoryIndex(agent, 'index')
    await expect(store.writeTopicMemory(agent, 'Memory', 'changed')).rejects.toThrow()
    await expect(store.readIdentity({ ...agent, id: '../b' })).rejects.toThrow()
    expect(await store.readMemoryIndex(agent)).toBe('index')
  })

  it('isolates memory per agent and rejects path traversal topic names', async () => {
    const { paths } = makeRoot('cowoo-memory-test-')
    const store = new AgentMemoryStore(paths)
    const feAgent = { id: 'fe', scope: 'project' as const, projectId: 'p1' }
    const beAgent = { id: 'be', scope: 'project' as const, projectId: 'p1' }

    await store.writeTopicMemory(feAgent, 'routing', 'Uses React Router')
    expect(await store.readTopicMemory(feAgent, 'routing')).toBe('Uses React Router')
    expect(await store.readTopicMemory(beAgent, 'routing')).toBeNull()
    expect(await store.listTopics(feAgent)).toEqual(['routing'])

    await expect(store.writeTopicMemory(feAgent, '../be/routing', 'evil')).rejects.toThrow()
    await expect(store.readTopicMemory(feAgent, '../../etc/passwd')).rejects.toThrow()
  })
})

describe('AgentMemoryStore SQLite storage', () => {
  it('keeps IDENTITY.md on disk while storing index and topics in SQLite', async () => {
    const { paths, db, store, p1 } = setupSqlite()
    await store.writeIdentity(p1, '# Identity')
    await store.writeMemoryIndex(p1, '# Index\n- topic')
    await store.writeTopicMemory(p1, 'Pitfalls', '')
    await store.writeTopicMemory(p1, 'decisions', 'Use WAL\r\nUnicode \u9879\u76ee')

    expect(await store.readIdentity(p1)).toBe('# Identity')
    expect(await store.readMemoryIndex(p1)).toBe('# Index\n- topic')
    expect(await store.listTopics(p1)).toEqual(['decisions', 'pitfalls'])
    expect(await store.readTopicMemory(p1, 'pitfalls')).toBe('')
    expect(await store.readTopicMemory(p1, 'decisions')).toBe('Use WAL\r\nUnicode \u9879\u76ee')
    expect(readdirSync(join(paths.projectsDir, 'p1', 'agents', p1.id))).toEqual(['IDENTITY.md'])
    expect(existsSync(join(paths.projectsDir, 'p1', 'agents', p1.id, 'memory'))).toBe(false)

    const rows = db
      .prepare(
        "SELECT json_extract(data,'$.key') AS key, json_extract(data,'$.pinned') AS pinned, json_extract(data,'$.projectId') AS projectId, json_extract(data,'$.form') AS form, json_extract(data,'$.kind') AS kind FROM memories ORDER BY key"
      )
      .all() as Array<{
      key: string
      pinned: number
      projectId: string
      form: string
      kind: string
    }>
    expect(rows).toEqual([
      { key: 'decisions', pinned: 0, projectId: 'p1', form: 'note', kind: 'knowledge' },
      { key: 'index', pinned: 1, projectId: 'p1', form: 'note', kind: 'knowledge' },
      { key: 'pitfalls', pinned: 0, projectId: 'p1', form: 'note', kind: 'knowledge' }
    ])
    expect(await store.memoryEntryState(p1, 'index')).toBe('active')
    expect(await store.memoryEntryState(p1, 'missing')).toBe('absent')
  })

  it('preserves absent versus empty snapshots and distinguishes archive from forget', async () => {
    const { store, p1, db } = setupSqlite()
    expect(await store.readMemoryIndexSnapshot(p1)).toBeNull()
    await store.writeMemoryIndex(p1, '')
    expect(await store.readMemoryIndexSnapshot(p1)).toBe('')

    await store.writeTopicMemory(p1, 'notes', 'initial')
    const beforeDelete = db
      .prepare("SELECT revision FROM memories WHERE entry_key='notes'")
      .get() as { revision: number }
    expect(await store.deleteTopicMemory(p1, 'notes')).toBe(true)
    expect(await store.deleteTopicMemory(p1, 'notes')).toBe(false)
    expect(await store.readTopicMemory(p1, 'notes')).toBeNull()
    expect(await store.listTopics(p1)).toEqual([])
    expect(await store.memoryEntryState(p1, 'notes')).toBe('archived')
    const archived = db.prepare("SELECT data FROM memories WHERE entry_key='notes'").get() as {
      data: string
    }
    expect(JSON.parse(archived.data).revision).toBe(beforeDelete.revision + 1)
    expect(JSON.parse(archived.data).status).toBe('archived')

    expect(await store.restoreTopicMemory(p1, 'notes')).toBe(true)
    expect(await store.readTopicMemory(p1, 'notes')).toBe('initial')
    await store.deleteTopicMemory(p1, 'notes')
    await store.writeTopicMemory(p1, 'notes', 'newer')
    expect(await store.readTopicMemory(p1, 'notes')).toBe('newer')
    expect(await store.listTopics(p1)).toEqual(['notes'])

    await store.writeTopicMemory(p1, 'secret', 'private payload')
    expect(await store.forgetTopicMemory(p1, 'secret')).toBe(true)
    expect(await store.forgetTopicMemory(p1, 'secret')).toBe(false)
    expect(await store.readTopicMemory(p1, 'secret')).toBeNull()
    expect(await store.listTopics(p1)).toEqual(['notes'])
    expect(await store.memoryEntryState(p1, 'secret')).toBe('forgotten')
    expect(store.isMemoryKeyForgotten(p1, 'secret')).toBe(true)
    expect(await store.restoreTopicMemory(p1, 'secret')).toBe(false)
    const forgotten = db
      .prepare("SELECT data FROM memories WHERE json_extract(data,'$.status')='forgotten'")
      .get() as { data: string }
    const parsed = JSON.parse(forgotten.data)
    expect(parsed.title).toBe('Forgotten')
    expect(parsed.content).toBe('')
    expect(parsed.key).toBeUndefined()
    expect(
      db.prepare("SELECT count(*) AS n FROM memory_fts WHERE memory_fts MATCH 'private'").get()?.n
    ).toBe(0)
  })

  it('isolates project agents and shares an unscoped global Agent across projects', async () => {
    const { store, p1, p2, global, db } = setupSqlite()
    await store.writeTopicMemory(p1, 'decisions', 'p1 decision')
    await store.writeTopicMemory(p2, 'decisions', 'p2 decision')
    await store.writeTopicMemory(global, 'decisions', 'shared decision')
    expect(await store.readTopicMemory(p1, 'decisions')).toBe('p1 decision')
    expect(await store.readTopicMemory(p2, 'decisions')).toBe('p2 decision')
    expect(await store.readTopicMemory(global, 'decisions')).toBe('shared decision')
    expect(
      db
        .prepare("SELECT count(*) AS n FROM memories WHERE json_extract(data,'$.key')='decisions'")
        .get()?.n
    ).toBe(3)
    const globalRow = db
      .prepare(
        "SELECT json_extract(data,'$.projectId') AS projectId FROM memories WHERE owner_id='global' AND entry_key='decisions'"
      )
      .get() as { projectId: string | null }
    expect(globalRow.projectId).toBeNull()
    const projectRow = db
      .prepare(
        "SELECT json_extract(data,'$.projectId') AS projectId FROM memories WHERE owner_id='p1-agent' AND entry_key='decisions'"
      )
      .get() as { projectId: string | null }
    expect(projectRow.projectId).toBe('p1')
  })

  it('serializes concurrent edits with revision-checked transactions', async () => {
    const { store, p1, db } = setupSqlite()
    await Promise.all([
      store.writeTopicMemory(p1, 'race', 'first'),
      store.writeTopicMemory(p1, 'race', 'second'),
      store.writeTopicMemory(p1, 'race', 'third')
    ])
    expect(await store.readTopicMemory(p1, 'race')).toBe('third')
    const row = db
      .prepare("SELECT revision FROM memories WHERE owner_id='p1-agent' AND entry_key='race'")
      .get() as { revision: number }
    expect(row.revision).toBe(3)
    expect(
      db
        .prepare(
          "SELECT count(*) AS n FROM memory_events e JOIN memories m ON m.id=e.memory_id WHERE m.entry_key='race'"
        )
        .get()?.n
    ).toBe(3)
  })

  it('exports and imports bounded Markdown through the validated adapter', async () => {
    const { store, p1 } = setupSqlite()
    await store.writeMemoryIndex(p1, '- [notes](notes)')
    await store.writeTopicMemory(p1, 'notes', '')
    await store.writeTopicMemory(p1, 'unicode', '# \u9879\u76ee\nhttps://example.com')
    const bundle = await store.exportMarkdown(p1)
    expect(bundle).toEqual({
      version: 1,
      files: [
        { key: 'index', content: '- [notes](notes)' },
        { key: 'notes', content: '' },
        { key: 'unicode', content: '# \u9879\u76ee\nhttps://example.com' }
      ]
    })

    await expect(store.exportMarkdown(p1, { maxFiles: 2 })).rejects.toThrow(/file limit/)
    await expect(store.exportMarkdown(p1, { maxBytes: 5 })).rejects.toThrow(/size limit/)
    await expect(
      store.importMarkdown(p1, {
        version: 1,
        files: [
          { key: 'index', content: 'a' },
          { key: 'index', content: 'b' }
        ]
      })
    ).rejects.toThrow(/Duplicate/)
    await expect(
      store.importMarkdown(p1, { version: 1, files: [{ key: 'Bad Key', content: 'x' }] })
    ).rejects.toThrow(/Invalid/)
    await expect(
      store.importMarkdown(p1, {
        version: 1,
        files: [{ key: 'notes', content: 'token sk-ant-abcdefghijklmnop' }]
      })
    ).rejects.toThrow(/credentials/)
    await expect(
      store.importMarkdown(p1, { version: 1, files: [{ key: 'notes', extra: 1 }] })
    ).rejects.toThrow()

    const result = await store.importMarkdown(p1, {
      version: 1,
      files: [
        { key: 'index', content: 'new index' },
        { key: 'replaced', content: 'fresh' }
      ]
    })
    expect(result).toEqual({ written: 2, removed: 0 })
    expect(await store.readMemoryIndex(p1)).toBe('new index')
    expect(await store.readTopicMemory(p1, 'replaced')).toBe('fresh')
    expect(await store.readTopicMemory(p1, 'notes')).toBe('')

    const replaced = await store.importMarkdown(
      p1,
      { version: 1, files: [{ key: 'replaced', content: 'only' }] },
      { replace: true }
    )
    expect(replaced).toEqual({ written: 1, removed: 3 })
    expect(await store.listTopics(p1)).toEqual(['replaced'])
  })

  it('rejects stale markdown restoration of forgotten topics and index without side effects', async () => {
    const { db, store, p1 } = setupSqlite()
    await store.writeMemoryIndex(p1, 'index original')
    await store.writeTopicMemory(p1, 'old', 'secret forgotten body')
    const topicBundle = await store.exportMarkdown(p1)
    const indexBundle = {
      version: 1 as const,
      files: [{ key: 'index', content: 'index original' }]
    }

    await store.forgetTopicMemory(p1, 'old')
    await store.forgetMemoryIndex(p1)
    const before = {
      events: db.prepare('SELECT count(*) AS n FROM memory_events').get()?.n,
      grants: db.prepare('SELECT count(*) AS n FROM memory_grants').get()?.n,
      revisions: db.prepare('SELECT count(*) AS n FROM agent_asset_revisions').get()?.n,
      memories: db.prepare('SELECT count(*) AS n FROM memories').get()?.n
    }
    const expectUnchanged = () => {
      expect({
        events: db.prepare('SELECT count(*) AS n FROM memory_events').get()?.n,
        grants: db.prepare('SELECT count(*) AS n FROM memory_grants').get()?.n,
        revisions: db.prepare('SELECT count(*) AS n FROM agent_asset_revisions').get()?.n,
        memories: db.prepare('SELECT count(*) AS n FROM memories').get()?.n
      }).toEqual(before)
    }

    await expect(store.importMarkdown(p1, topicBundle)).rejects.toThrow('forbidden')
    await expect(store.importMarkdown(p1, indexBundle)).rejects.toThrow('forbidden')
    await expect(
      store.importMarkdown(p1, {
        version: 1,
        files: [{ key: 'renamed', content: '  SECRET forgotten body ' }]
      })
    ).rejects.toThrow('forbidden')
    await expect(
      store.importMarkdown(
        p1,
        {
          version: 1,
          files: [{ key: 'old', content: 'secret forgotten body' }]
        },
        { source: 'manual' } as never
      )
    ).rejects.toThrow('forbidden')

    expectUnchanged()
    expect(await store.readTopicMemory(p1, 'old')).toBeNull()
    expect(await store.readMemoryIndexSnapshot(p1)).toBeNull()
    expect(await store.memoryEntryState(p1, 'old')).toBe('forgotten')
    expect(await store.memoryEntryState(p1, 'index')).toBe('forgotten')
    expect(
      db.prepare("SELECT count(*) AS n FROM memory_fts WHERE memory_fts MATCH 'secret'").get()?.n
    ).toBe(0)

    await expect(store.writeTopicMemory(p1, 'old', 'secret forgotten body')).rejects.toThrow(
      'forbidden'
    )
    await expect(store.writeTopicMemory(p1, 'old', 'brand new body')).rejects.toThrow('forbidden')
    await expect(store.writeTopicMemory(p1, 'renamed', 'secret forgotten body')).rejects.toThrow(
      'forbidden'
    )
    await expect(store.writeMemoryIndex(p1, 'index original')).rejects.toThrow('forbidden')
    expectUnchanged()

    await store.writeTopicMemory(p1, 'unrelated', 'brand new body')
    expect(await store.readTopicMemory(p1, 'unrelated')).toBe('brand new body')
    await store.writeTopicMemory(p1, 'old', 'fresh owner topic', { ownerEdit: true })
    await store.writeMemoryIndex(p1, 'fresh owner index', { ownerEdit: true })
    expect(await store.readTopicMemory(p1, 'old')).toBe('fresh owner topic')
    expect(await store.readMemoryIndex(p1)).toBe('fresh owner index')
  })

  it('reserves the index across topic operations and aliases', async () => {
    const { store, p1 } = setupSqlite()
    await store.writeMemoryIndex(p1, 'index original')

    for (const alias of ['index', 'INDEX', ' index ', 'Index']) {
      await expect(store.writeTopicMemory(p1, alias, 'topic only')).rejects.toThrow()
      await expect(store.readTopicMemory(p1, alias)).rejects.toThrow()
      await expect(store.deleteTopicMemory(p1, alias)).rejects.toThrow()
      await expect(store.restoreTopicMemory(p1, alias)).rejects.toThrow()
      await expect(store.forgetTopicMemory(p1, alias)).rejects.toThrow()
    }
    await expect(store.memoryEntryState(p1, 'INDEX')).rejects.toThrow()
    expect(() => store.isMemoryKeyForgotten(p1, ' index ')).toThrow()

    expect(await store.readMemoryIndex(p1)).toBe('index original')
    expect(await store.listTopics(p1)).toEqual([])
    expect(await store.exportMarkdown(p1)).toEqual({
      version: 1,
      files: [{ key: 'index', content: 'index original' }]
    })
    expect(await store.forgetMemoryIndex(p1)).toBe(true)
    expect(await store.readMemoryIndexSnapshot(p1)).toBeNull()
    expect(await store.memoryEntryState(p1, 'index')).toBe('forgotten')
  })

  it('enforces expected revisions for stale writers and reports snapshots', async () => {
    const { db, store, p1 } = setupSqlite()
    await store.writeTopicMemory(p1, 'stale', 'v1')
    const first = await store.readEntrySnapshot(p1, 'stale')
    expect(first).toEqual({ content: 'v1', revision: 1, state: 'active' })
    expect(await store.readEntrySnapshot(p1, 'missing')).toEqual({
      content: null,
      revision: null,
      state: 'absent'
    })

    await store.writeTopicMemory(p1, 'stale', 'v2')
    const eventsBefore = db.prepare('SELECT count(*) AS n FROM memory_events').get()?.n
    await expect(
      store.writeTopicMemory(p1, 'stale', 'stale write', { expectedRevision: first.revision })
    ).rejects.toThrow('conflict')
    await expect(
      store.writeTopicMemory(p1, 'stale', 'stale create', { expectedRevision: null })
    ).rejects.toThrow('conflict')
    expect(await store.readTopicMemory(p1, 'stale')).toBe('v2')
    expect(db.prepare('SELECT count(*) AS n FROM memory_events').get()?.n).toBe(eventsBefore)

    const second = await store.readEntrySnapshot(p1, 'stale')
    await store.writeTopicMemory(p1, 'stale', 'v3', { expectedRevision: second.revision })
    expect(await store.readTopicMemory(p1, 'stale')).toBe('v3')
    const current = await store.readEntrySnapshot(p1, 'stale')
    await expect(store.deleteTopicMemory(p1, 'stale', { expectedRevision: 1 })).rejects.toThrow(
      'conflict'
    )
    expect(await store.deleteTopicMemory(p1, 'stale', { expectedRevision: current.revision })).toBe(
      true
    )
    const archived = await store.readEntrySnapshot(p1, 'stale')
    expect(archived).toEqual({ content: null, revision: current.revision! + 1, state: 'archived' })
    await expect(
      store.restoreTopicMemory(p1, 'stale', { expectedRevision: current.revision })
    ).rejects.toThrow('conflict')
    expect(
      await store.restoreTopicMemory(p1, 'stale', { expectedRevision: archived.revision })
    ).toBe(true)
  })

  it('rolls back archive restores atomically when a later update fails', async () => {
    const { db, store, p1 } = setupSqlite()
    await store.writeTopicMemory(p1, 'restore', 'v1')
    await store.deleteTopicMemory(p1, 'restore')
    const before = {
      content: db.prepare("SELECT data FROM memories WHERE entry_key='restore'").get()?.data,
      events: db.prepare('SELECT count(*) AS n FROM memory_events').get()?.n,
      grants: db.prepare('SELECT count(*) AS n FROM memory_grants').get()?.n
    }
    db.exec(`CREATE TRIGGER fail_restore BEFORE UPDATE ON memories
      WHEN OLD.status='archived' AND json_extract(NEW.data,'$.status')='active'
      BEGIN SELECT RAISE(ABORT, 'restore failed'); END;`)
    try {
      await expect(store.writeTopicMemory(p1, 'restore', 'v2')).rejects.toThrow(/restore failed/)
      expect(db.prepare("SELECT data FROM memories WHERE entry_key='restore'").get()?.data).toBe(
        before.content
      )
      expect(db.prepare('SELECT count(*) AS n FROM memory_events').get()?.n).toBe(before.events)
      expect(db.prepare('SELECT count(*) AS n FROM memory_grants').get()?.n).toBe(before.grants)
      expect(await store.readTopicMemory(p1, 'restore')).toBeNull()
      expect(await store.memoryEntryState(p1, 'restore')).toBe('archived')
    } finally {
      db.exec('DROP TRIGGER fail_restore')
    }
    expect(await store.restoreTopicMemory(p1, 'restore')).toBe(true)
    expect(await store.readTopicMemory(p1, 'restore')).toBe('v1')
  })

  it('imports markdown files atomically and cleans up replace mode atomically', async () => {
    const { db, store, p1 } = setupSqlite()
    const before = db.prepare('SELECT count(*) AS n FROM memory_events').get()?.n
    db.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON memories
      WHEN NEW.entry_key='second'
      BEGIN SELECT RAISE(ABORT, 'second failed'); END;`)
    try {
      await expect(
        store.importMarkdown(p1, {
          version: 1,
          files: [
            { key: 'first', content: 'first body' },
            { key: 'second', content: 'second body' }
          ]
        })
      ).rejects.toThrow(/second failed/)
      expect(await store.readTopicMemory(p1, 'first')).toBeNull()
      expect(await store.readTopicMemory(p1, 'second')).toBeNull()
      expect(db.prepare('SELECT count(*) AS n FROM memory_events').get()?.n).toBe(before)
    } finally {
      db.exec('DROP TRIGGER fail_second')
    }

    await store.writeTopicMemory(p1, 'keep', 'keep body')
    await store.writeTopicMemory(p1, 'drop', 'drop body')
    const cleanupBefore = {
      keep: await store.readTopicMemory(p1, 'keep'),
      drop: await store.readTopicMemory(p1, 'drop'),
      events: db.prepare('SELECT count(*) AS n FROM memory_events').get()?.n,
      grants: db.prepare('SELECT count(*) AS n FROM memory_grants').get()?.n
    }
    db.exec(`CREATE TRIGGER fail_archive BEFORE UPDATE ON memories
      WHEN OLD.entry_key='drop' AND json_extract(NEW.data,'$.status')='archived'
      BEGIN SELECT RAISE(ABORT, 'archive failed'); END;`)
    try {
      await expect(
        store.importMarkdown(
          p1,
          {
            version: 1,
            files: [
              { key: 'keep', content: 'keep updated' },
              { key: 'written', content: 'written body' }
            ]
          },
          { replace: true }
        )
      ).rejects.toThrow(/archive failed/)
      expect(await store.readTopicMemory(p1, 'keep')).toBe(cleanupBefore.keep)
      expect(await store.readTopicMemory(p1, 'drop')).toBe(cleanupBefore.drop)
      expect(await store.readTopicMemory(p1, 'written')).toBeNull()
      expect(db.prepare('SELECT count(*) AS n FROM memory_events').get()?.n).toBe(
        cleanupBefore.events
      )
      expect(db.prepare('SELECT count(*) AS n FROM memory_grants').get()?.n).toBe(
        cleanupBefore.grants
      )
    } finally {
      db.exec('DROP TRIGGER fail_archive')
    }

    const result = await store.importMarkdown(
      p1,
      { version: 1, files: [{ key: 'written', content: 'written body' }] },
      { replace: true }
    )
    expect(result).toEqual({ written: 1, removed: 2 })
    expect(await store.listTopics(p1)).toEqual(['written'])
  })

  it('lists many topic names from metadata paging and bounds export before reading extra bodies', async () => {
    const { store, p1 } = setupSqlite()
    for (let index = 0; index < 75; index++) {
      await store.writeTopicMemory(p1, `topic-${String(index).padStart(2, '0')}`, `body-${index}`)
    }
    const topics = await store.listTopics(p1)
    expect(topics).toHaveLength(75)
    expect(topics[0]).toBe('topic-00')
    expect(topics.at(-1)).toBe('topic-74')
    await expect(store.exportMarkdown(p1, { maxFiles: 10 })).rejects.toThrow(/file limit/)
    const exported = await store.exportMarkdown(p1)
    expect(exported.files).toHaveLength(75)
  })
})
