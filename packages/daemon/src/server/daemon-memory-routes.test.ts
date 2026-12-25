import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  InMemoryMemorySessionStateStore,
  resolveMemorySessionPolicy,
  recordTurnNativeSession,
  releaseMemoryTurnPolicy
} from '../memory/memory-session-policy.js'
import { Hono } from 'hono'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { WOO_AGENT_ID, WOO_THREAD_ID } from '@cowoo/shared'
import { TurnCredentials } from '../auth/turn-credentials.js'
import { memoryFixture } from '../memory/memory-fixture.test-support.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { ProjectRepository } from '../db/project-repository.js'
import { WOO_STORAGE_PROJECT_ID } from '../woo/woo-identity.js'
import { briefingTurns } from '../woo/woo-access.js'
import { configureDaemonMiddleware } from './daemon-route-helpers.js'
import { setupCliPolicyAndContext } from './daemon-cli-context-routes.js'
import { registerMemoryRoutes } from './daemon-memory-routes.js'
import { registerWorkspaceRoutes } from './daemon-workspace-routes.js'
import { readWooPreferences } from '../woo/woo-preferences.js'

let f: ReturnType<typeof memoryFixture>,
  app: Hono,
  credentials: TurnCredentials,
  signal: AbortController
const woo = {
  agentId: WOO_AGENT_ID,
  threadId: WOO_THREAD_ID,
  projectId: WOO_STORAGE_PROJECT_ID,
  sourceMessageId: 'reply'
}
const agent = { agentId: 'local', projectId: 'a', threadId: 'project', sourceMessageId: 'response' }
const master = 'desktop'
const token = (caller: typeof agent, external = false) =>
  credentials.issue(
    caller,
    false,
    signal.signal,
    external ? { origin: { senderTrustTier: 'collaborator' } as never } : undefined
  )
let stateStore: InMemoryMemorySessionStateStore
const turnKey = 'project:local:response'
const engine = { engine: 'codex', transport: 'codex-app-server' } as const
function policy() {
  return {
    db: f.db,
    stateStore,
    threadId: agent.threadId,
    agentId: agent.agentId,
    agent: engine,
    reader: f.store,
    actor: f.local,
    audience: { kind: 'project-agent', projectId: 'a', agentId: 'local' },
    memoryEpoch: f.store.epoch(),
    profileVersion: null,
    allowLegacyHandle: true,
    exposures: [],
    now: () => 100
  } as const
}
let approvals: string[]
beforeEach(async () => {
  f = memoryFixture()
  const { db } = f
  db.exec(`INSERT INTO threads(id,project_id,title,created_at,updated_at) VALUES('project','a','T',1,1);
 INSERT INTO messages(id,thread_id,sender_type,sender_agent_id,content,status,created_at) VALUES
 ('user','project','user',NULL,'Ask','done',1),('response','project','agent','local','','streaming',2),
 ('request','${WOO_THREAD_ID}','user',NULL,'I enjoy tea','done',1),('reply','${WOO_THREAD_ID}','agent','${WOO_AGENT_ID}','','streaming',2);
 INSERT INTO woo_turns(id,request_message_id,response_message_id,state) VALUES('w','request','reply','running')`)
  stateStore = new InMemoryMemorySessionStateStore()
  await resolveMemorySessionPolicy({ ...policy(), turnKey })
  await recordTurnNativeSession(turnKey, 'session')
  const paths = resolveCowooPaths('/unused')
  const memoryStore = new AgentMemoryStore(paths, { db, memoryStore: f.store })
  const repository = new ProjectRepository(db, paths, memoryStore)
  app = new Hono()
  signal = new AbortController()
  credentials = new TurnCredentials()
  configureDaemonMiddleware(app, master, credentials)
  approvals = []
  setupCliPolicyAndContext(app, {
    db,
    requestLocalApproval: async ({ action }) => {
      approvals.push(action)
      return 'allow_once'
    }
  })
  registerMemoryRoutes(app, { db, memoryStore, repository, memories: f.store, broadcast: () => {} })
})
afterEach(() => {
  releaseMemoryTurnPolicy(turnKey)
  f.database.close()
})
async function api(
  auth: string,
  path: string,
  body?: unknown,
  status = 200,
  method = body ? 'POST' : 'GET'
) {
  const r = await app.request('/api/' + path, {
    method,
    headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  const data = await r.json()
  expect(r.status, JSON.stringify(data)).toBe(status)
  return data
}
const draft = { kind: 'preference', form: 'fact', content: 'I enjoy tea', title: 'Tea' }
it('keeps candidates hidden and rejects forged scopes, stale writes and turn approvals', async () => {
  const user = token(woo),
    member = token(agent)
  const input = { draft, operationId: 'learn' }
  await api(user, 'memories', { ...input, caller: agent }, 400)
  await api(user, 'memories', { ...input, messageIds: ['response'] }, 403)
  const { id, status } = await api(user, 'memories', input)
  expect(status).toBe('pending')
  expect(await api(master, 'owner/memories/receipt')).toBeNull()
  expect((await api(user, 'memories/candidates')).items).toEqual([])
  await api(member, 'memories/' + id, undefined, 404)
  const decision = { id, revision: 1, operationId: 'accept' }
  await api(user, 'memories/' + id + '/confirm', decision, 403)
  await api(master, 'memories/' + id + '/confirm', decision)
  await api(
    master,
    'memories/' + id + '/correct',
    { revision: 1, operationId: 'stale', patch: { title: 'New' } },
    409
  )
  const proposal = await api(user, 'memories/' + id + '/share', {
    revision: 2,
    operationId: 'share',
    target: { audience: 'project', projectId: 'a' }
  })
  await api(member, 'memories/' + id, undefined, 404)
  const { expiresAt, ...approval } = proposal
  expect(expiresAt).toBeGreaterThan(0)
  await api(user, 'owner/memories/approve', { ...approval, approve: true }, 403)
  await api(master, 'owner/memories/approve', { ...approval, approve: true })
  expect((await api(master, 'owner/memories?visibility=private')).items).toEqual([])
  expect((await api(master, 'owner/memories?visibility=shared')).items).toMatchObject([{ id }])
  expect(await api(member, 'memories/' + id)).toMatchObject({
    shared: true,
    content: draft.content
  })
  await api(member, 'memories/' + id + '/evidence', undefined, 404)
  await api(member, 'memories/' + id + '/forget', decision, 404)
  await api(master, 'memories/' + id + '/unshare', {
    revision: 3,
    operationId: 'unshare',
    target: approval.target
  })
  await api(member, 'memories/' + id, undefined, 404)
  const resume = await resolveMemorySessionPolicy({
    ...policy(),
    legacyResumeHandle: { ...engine, nativeSessionId: 'session' }
  })
  expect(resume.resumeHandle).toBeUndefined()
  expect(resume.invalidationReason).toBe('memory_unavailable')
})
it('limits discovery and writes to current local human turns', async () => {
  const user = token(woo)
  expect((await api(user, 'cli/context?schema=memory.learn')).inputSchema.type).toBe('object')
  await api(user, 'cli/context?schema=memory.confirm', undefined, 403)
  await api(user, 'woo/learned-preferences', {}, 403)
  await api(token(agent), 'profile', undefined, 403)
  for (const auth of [token(agent, true), token(woo, true)]) {
    await api(auth, 'memories', undefined, 403)
    await api(auth, 'agents/me/memory', undefined, 403)
  }
  briefingTurns.set(f.db, 'reply')
  await api(user, 'memories', undefined, 403)
  briefingTurns.delete(f.db)
  f.db.exec("UPDATE woo_turns SET source_message_id='user'")
  await api(user, 'memories', undefined, 403)
  f.db.exec("DELETE FROM woo_turns;UPDATE messages SET turn_anchor=1 WHERE id='reply'")
  await api(user, 'memories', { draft, operationId: 'denied' }, 403)
  signal.abort()
  await api(user, 'memories', undefined, 401)
})
it('rekeys an accepted suggestion when the owner replaces its content', async () => {
  const { id } = await api(token(woo), 'memories', { draft, operationId: 'learn' })
  await api(master, 'memories/' + id + '/confirm', { revision: 1, operationId: 'accept' })
  const original = await api(master, 'memories/' + id)
  expect(original.key).toBeTruthy()
  await api(master, 'memories/' + id + '/correct', {
    revision: 2,
    operationId: 'edit',
    patch: { content: 'I enjoy coffee' }
  })
  const edited = await api(master, 'memories/' + id)
  expect(edited.key).not.toBe(original.key)
  expect(edited.content).toBe('I enjoy coffee')
})

it('exposes the generated user profile only to the local owner', async () => {
  const user = token(woo)
  const view = await api(master, 'owner/profile')
  expect(view).toMatchObject({
    markdown: '',
    revision: 0,
    pending: false,
    running: false,
    sources: []
  })
  await api(master, 'owner/profile/refresh', { operationId: 'refresh' })
  expect(await api(master, 'owner/profile/history')).toEqual({ items: [] })
  await api(master, 'owner/profile/history/1', undefined, 404)
  await api(master, 'owner/profile/history/0', undefined, 400)
  await api(user, 'owner/profile', undefined, 403)
  await api(user, 'owner/profile/refresh', { operationId: 'refresh' }, 403)
  await api(user, 'owner/profile/history', undefined, 403)
})

it('checks profile intent and revisions with desktop-only undo', async () => {
  const user = token(woo)
  const initial = readWooPreferences(f.db).preferences
  f.db
    .prepare('UPDATE woo_preferences SET revision=1,preferences_json=?')
    .run(JSON.stringify(initial))
  const input = { revision: 1, operationId: 'change', preferences: { ...initial, tone: 'direct' } }
  expect((await api(user, 'profile', input, 200, 'PUT')).status).toBe('pending')
  f.db.exec("UPDATE messages SET content='Please be direct' WHERE id='request'")
  expect((await api(user, 'profile', input, 200, 'PUT')).revision).toBe(2)
  await api(user, 'profile', { ...input, operationId: 'other' }, 409, 'PUT')
  const undo = { id: 'profile', revision: 2, operationId: 'undo', previousOperationId: 'change' }
  expect(await api(master, 'owner/memories/receipt')).toMatchObject({
    id: 'profile',
    previousOperationId: 'change',
    revision: 2
  })
  await api(user, 'owner/memories/receipt', undefined, 403)
  await api(user, 'owner/profile/undo', undo, 403)
  await api(master, 'owner/profile/undo', undo)
  expect(await api(master, 'owner/memories/receipt')).toBeNull()
  await api(master, 'owner/profile/undo', undo, 409)
  expect((await api(user, 'profile')).preferences).toEqual(initial)
})
it('uses the trusted editor for revision-bound writes and rejects forgotten bundles', async () => {
  const base = 'owner/agents/local/memories'
  const edit = { key: 'topic', content: 'First', expectedRevision: null }
  await api(token(agent), base + '/edit', edit, 403)
  expect((await api(master, base + '/edit', edit)).revision).toBe(1)
  await api(master, base + '/edit', edit, 409)
  const bundle = await api(master, base + '/export')
  const { id } = (await api(master, base)).items[0]
  await api(master, base + '/forget', { id, revision: 1, operationId: 'erase' })
  await api(master, base + '/import', bundle, 403)
  expect((await api(master, base + '/export')).files).toEqual([])
})

it('runs CLI discovery, ignored and pending outcomes with real scoped and expired credentials', async () => {
  const { runCowooCli } = await import('@cowoo/cli')
  async function cli(auth: string, args: string[], body?: unknown, code = 0) {
    let out = '',
      err = ''
    const exit = await runCowooCli(
      [...args, '--json', ...(body ? ['--stdin'] : [])],
      { stdin: JSON.stringify(body), stdout: (s) => (out += s), stderr: (s) => (err += s) },
      {
        env: {
          COWOO_TURN_TOKEN: auth,
          COWOO_DAEMON_URL: 'http://localhost',
          COWOO_DAEMON_TOKEN: master
        },
        fetchImpl: async (url, init) => app.request(String(url), init)
      }
    )
    expect(exit, err).toBe(code)
    return out
  }
  const user = token(woo)
  const member = token(agent)
  const command = ['memory', 'learn']
  const input = { operationId: 'save', draft }
  expect(JSON.parse(await cli(user, command, input)).status).toBe('pending')
  expect(
    JSON.parse(
      await cli(user, command, {
        ...input,
        operationId: 'ignored',
        draft: { ...draft, content: 'Today only' }
      })
    ).status
  ).toBe('ignored')
  expect(
    JSON.parse(await cli(user, ['profile', 'schema', 'update'])).inputSchema.properties
  ).toHaveProperty('revision')
  expect(await cli(user, ['memory', '--help'])).not.toContain('memory confirm')
  expect(await cli(member, ['memory', '--help'])).toContain('memory topics')
  const record = JSON.parse(await cli(member, command, input))
  expect(
    JSON.parse(await cli(member, ['memory', 'search', '--query', 'tea', '--limit', '1'])).items[0]
      .id
  ).toBe(record.id)
  await cli(
    member,
    ['memory', 'correct', record.id],
    { operationId: 'bad', revision: 5, patch: { title: 'Changed' } },
    1
  )
  await cli(member, command, { ...input, ownerId: 'other' }, 1)
  await cli(member, ['memory', 'get', record.id, '--agent', 'other'], undefined, 2)
  await cli(token(agent, true), ['memory', 'list'], undefined, 3)
  f.db.exec("UPDATE woo_turns SET source_message_id='user'")
  await cli(user, command, input, 3)
  f.db.exec("DELETE FROM woo_turns;UPDATE messages SET turn_anchor=1 WHERE id='reply'")
  await cli(user, command, input, 3)
  signal.abort()
  await cli(user, ['memory', 'list'], undefined, 3)
})

it('rejects restoring archived topics from agent_turn, avoids partial identity writes, tracks reads, and allows remote update-identity', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-ws-mem-'))
  try {
    const paths = resolveCowooPaths(root)
    const memoryStore = new AgentMemoryStore(paths, { db: f.db, memoryStore: f.store })
    const repository = new ProjectRepository(f.db, paths, memoryStore)
    const wsApp = new Hono()
    configureDaemonMiddleware(wsApp, master, credentials)
    setupCliPolicyAndContext(wsApp, { db: f.db })
    registerMemoryRoutes(wsApp, {
      db: f.db,
      memoryStore,
      repository,
      memories: f.store,
      broadcast: () => {}
    })
    registerWorkspaceRoutes(wsApp, {
      db: f.db,
      paths,
      repository,
      memoryStore,
      turnRunner: {} as never,
      selectManagerEngine: async () => 'claude',
      broadcast: () => {}
    })
    const req = async (
      auth: string,
      path: string,
      body?: unknown,
      status = 200,
      method = body ? 'POST' : 'GET'
    ) => {
      const res = await wsApp.request('/api/' + path, {
        method,
        headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      })
      const data = await res.json()
      expect(res.status, JSON.stringify(data)).toBe(status)
      return data
    }

    const base = 'owner/agents/local/memories'
    await req(master, base + '/edit', {
      key: 'topic-a',
      content: 'Archived note',
      expectedRevision: null
    })
    await req(master, base + '/edit', {
      key: 'topic-live',
      content: 'Live note',
      expectedRevision: null
    })
    const listed = (await req(master, base)).items as Array<{
      id: string
      revision: number
      key: string
    }>
    const archivedItem = listed.find((i) => i.key === 'topic-a')!
    const liveItem = listed.find((i) => i.key === 'topic-live')!
    await req(master, base + '/archive', {
      id: archivedItem.id,
      revision: archivedItem.revision,
      operationId: 'arch-1'
    })

    const agentToken = token(agent)
    await req(
      agentToken,
      'agents/me/memory/topics/topic-a',
      { content: 'Re-create archived' },
      403,
      'PUT'
    )

    await req(agentToken, 'agents/me/memory/topics/topic-live')
    const tracked = await stateStore.read(agent.threadId, agent.agentId)
    const exposures =
      tracked?.sessions[`project-agent:${agent.projectId}:${agent.agentId}`]?.exposures
    expect(exposures?.some((e) => e.id === liveItem.id)).toBe(true)

    await req(master, base + '/edit', {
      key: 'index',
      content: 'Index note',
      expectedRevision: null
    })
    const indexRec = (
      (await req(master, base)).items as Array<{ id: string; revision: number; key: string }>
    ).find((item) => item.key === 'index')!
    await req(master, base + '/forget', {
      id: indexRec.id,
      revision: indexRec.revision,
      operationId: 'forget-index'
    })

    await req(
      agentToken,
      'agents/me/memory',
      { memoryIndexMd: 'Index note', identityMd: 'Should not persist' },
      403,
      'PUT'
    )
    const identityAfter = await req(agentToken, 'agents/me/memory')
    expect(identityAfter.identityMd).not.toBe('Should not persist')

    const remoteOwnerToken = credentials.issue(agent, false, signal.signal, {
      origin: {
        provider: 'feishu',
        externalMessageId: 'om_1',
        externalChatId: 'oc_1',
        senderTrustTier: 'owner'
      }
    })
    expect(
      (
        await req(
          remoteOwnerToken,
          'agents/me/identity',
          { scopeSummary: 'Updated summary', identityMd: '# Updated' },
          200,
          'PUT'
        )
      ).identityMd
    ).toBe('# Updated')

    // Familiarization streaming turn with no user message still gets agent memory access via humanTriggered.
    f.db.exec(
      `INSERT INTO threads(id,project_id,title,created_at,updated_at) VALUES('fam-thread','a','Lead',1,1);
       INSERT INTO messages(id,thread_id,sender_type,sender_agent_id,content,status,created_at) VALUES('fam-reply','fam-thread','agent','local','','streaming',2)`
    )
    const famToken = credentials.issue(
      { projectId: 'a', threadId: 'fam-thread', agentId: 'local', sourceMessageId: 'fam-reply' },
      false,
      signal.signal,
      { humanTriggered: true }
    )
    await req(
      famToken,
      'agents/me/memory/topics/onboarding',
      { content: 'Verified repo' },
      200,
      'PUT'
    )

    // PUT with empty body still tracks returned memoryIndexMd exposure; invalid topic slug returns 400.
    await req(master, base + '/edit', {
      key: 'index',
      content: 'Fresh index',
      expectedRevision: null
    })
    const freshIndex = ((await req(master, base)).items as Array<{ id: string; key: string }>).find(
      (item) => item.key === 'index'
    )!
    await req(agentToken, 'agents/me/memory', {}, 200, 'PUT')
    const afterEmptyPut = await stateStore.read(agent.threadId, agent.agentId)
    expect(
      afterEmptyPut?.sessions[`project-agent:${agent.projectId}:${agent.agentId}`]?.exposures.some(
        (e) => e.id === freshIndex.id
      )
    ).toBe(true)

    await req(agentToken, 'agents/me/memory/topics/bad..slug', undefined, 400, 'GET')

    // PUT /memory pre-checks tracking before persisting so blocked turns never partially write.
    const beforeBlockedPut = await req(master, `agents/${agent.agentId}/memory`)
    releaseMemoryTurnPolicy([agent.threadId, agent.agentId, agent.sourceMessageId].join(':'))
    await req(
      agentToken,
      'agents/me/memory',
      {
        identityMd: 'Blocked identity',
        memoryIndexMd: 'Blocked index',
        scopeSummary: 'Blocked scope'
      },
      403,
      'PUT'
    )
    const afterBlockedPut = await req(master, `agents/${agent.agentId}/memory`)
    expect(afterBlockedPut.identityMd).toBe(beforeBlockedPut.identityMd)
    expect(afterBlockedPut.memoryIndexMd).toBe(beforeBlockedPut.memoryIndexMd)
    expect((afterBlockedPut.agent as { scopeSummary?: string }).scopeSummary).toBe(
      (beforeBlockedPut.agent as { scopeSummary?: string }).scopeSummary
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('only prompts for eligible owner facts while preserving ask-mode approval', async () => {
  const user = credentials.issue(woo, false, signal.signal, { permissionMode: 'ask' })
  const learn = { draft, operationId: 'learn' }
  const message = f.db.prepare("UPDATE messages SET content=? WHERE id='request'")
  message.run('Check tomorrow. Also remember I enjoy tea.')
  await api(user, 'memories', { operationId: 'invalid' }, 400)
  for (const operationId of ['a', 'b']) {
    expect(await api(user, 'memories', { ...learn, operationId })).toMatchObject({
      status: 'ignored',
      reason: 'unsupported_or_temporary'
    })
  }
  const { preferences, revision } = readWooPreferences(f.db)
  await api(
    user,
    'profile',
    { preferences: { ...preferences, tone: 'direct' }, revision, operationId: 'fallback' },
    403,
    'PUT'
  )
  expect(approvals).toEqual([])
  expect(f.db.prepare('SELECT count(*) AS n FROM memories').get()).toEqual({ n: 0 })
  message.run('Remember I enjoy tea')
  expect(await api(user, 'memories', learn)).toMatchObject({ status: 'recorded' })
  expect(approvals).toEqual(['memory.learn'])
})

it('binds observations to local work requests without exposing prior evidence', async () => {
  const path = 'memories/observe-user'
  const input = { habit: 'small_commits' }
  const member = token(agent)
  await api(master, path, input, 403)
  await api(token(woo), path, input, 403)
  await api(token(agent, true), path, input, 403)
  await api(member, path, { ...input, projectId: 'b' }, 400)
  await api(member, path, input, 400)
  f.db.exec("UPDATE messages SET content='Do not use small commits' WHERE id='user'")
  await api(member, path, input, 400)
  f.db.exec("UPDATE messages SET content='I prefer small commits' WHERE id='user'")
  await api(member, path, input)
  await api(member, path, input)
  const rows = f.db.prepare('SELECT * FROM profile_observations').all()
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ message_id: 'user', agent_id: 'local' })
  expect(JSON.stringify(rows)).not.toContain('I prefer')
})

it('restricts profile decisions to the owner and honors permanent habit dismissal', async () => {
  const path = 'owner/profile/visibility'
  const input = {
    sharingVersion: (await api(master, 'owner/profile')).sharingVersion,
    operationId: 'owner',
    subject: 'settings',
    visibility: 'lead',
    revision: 0
  }
  const member = token(agent)
  await api(member, path, input, 403)
  await api(master, path, input)
  expect((await api(master, 'owner/profile')).settingsVisibility).toBe('lead')
  await api(master, path, { ...input, visibility: 'team' }, 409)
  expect((await api(master, 'owner/profile')).settingsVisibility).toBe('lead')
  await api(
    master,
    path,
    { ...input, sharingVersion: (await api(master, 'owner/profile')).sharingVersion, revision: 1 },
    409
  )
  f.db
    .prepare("UPDATE messages SET content='I prefer small commits',created_at=? WHERE id='user'")
    .run(Date.now() - 10)
  f.db.prepare("UPDATE messages SET created_at=? WHERE id='response'").run(Date.now())
  const observe = () => api(member, 'memories/observe-user', { habit: 'small_commits' })
  await observe()
  const profile = () => api(master, 'owner/profile')
  expect((await profile()).habits[0]).toMatchObject({
    visibility: 'woo',
    confirmed: false,
    evidence: [{ messageId: 'user' }]
  })
  const habit = {
    ...input,
    sharingVersion: (await profile()).sharingVersion,
    subject: 'habit:small_commits',
    visibility: 'team'
  }
  await api(master, path, habit)
  expect((await profile()).habits[0]).toMatchObject({ visibility: 'team', confirmed: true })
  await api(master, path, {
    ...habit,
    sharingVersion: (await profile()).sharingVersion,
    visibility: 'forgotten'
  })
  await observe()
  expect((await profile()).habits).toEqual([])
})

it('checks the request independently of structured agent names and rejects negation', async () => {
  const member = token(agent)
  const submit = async (text: string, status: number) => {
    f.db.prepare('UPDATE messages SET content=? WHERE id=?').run(text, 'user')
    await api(member, 'memories/observe-user', { habit: 'small_commits' }, status)
  }
  await submit('@Local I prefer small commits for owner@example.org', 400)
  await submit('@Unknown I prefer small commits', 400)
  await submit('<mention>@Unknown</mention> I prefer small commits', 400)
  await submit('@Local I don\u2019t like small commits', 400)
  await submit('<mention>@Small Commits</mention> Review files', 400)
  await submit('<mention>@Local</mention> \u522b\u5206\u522b\u63d0\u4ea4', 400)
  await submit('<mention>@Local</mention> \u8bf7\u5206\u522b\u63d0\u4ea4', 200)
})

it('limits the personal letter and its corrections to the owner and excludes hidden or stale work', async () => {
  const path = 'owner/profile/letter?locale=en'
  const feedback = 'owner/profile/feedback'
  const body = {
    content: 'I prefer small batches only for commits.',
    title: 'How we work',
    revision: 0,
    operationId: 'correct-letter'
  }
  await api(token(agent), path, undefined, 403)
  await api(token(woo), feedback, body, 403)
  const now = Date.now()
  f.db.prepare("UPDATE threads SET last_user_message_at=? WHERE id='project'").run(now)
  expect((await api(master, path)).recent).toEqual([])
  f.db.prepare("UPDATE messages SET created_at=? WHERE id='user'").run(now)
  expect((await api(master, path)).recent).toMatchObject([{ threadId: 'project', title: 'T' }])
  f.db.exec("UPDATE threads SET hidden=1 WHERE id='project'")
  expect((await api(master, path)).recent).toEqual([])
  await api(master, feedback, { ...body, revision: 3 }, 409)
  await api(master, feedback, { ...body, content: 'My password is a secret' }, 400)
  const response = await api(master, feedback, body)
  expect(response.id).toBeTruthy()
  expect(await api(master, 'owner/memories/' + response.id + '/entry')).toMatchObject({
    pinned: true,
    kind: 'preference',
    content: body.content
  })
  f.db.exec(
    "UPDATE threads SET hidden=0 WHERE id='project'; UPDATE messages SET created_at=1 WHERE id='user'"
  )
  await api(token(agent), 'memories/' + response.id, undefined, 404)
})
it('dismisses a pending observation without blocking future evidence', async () => {
  const member = token(agent)
  f.db
    .prepare("UPDATE messages SET content='Please run tests',created_at=? WHERE id='user'")
    .run(Date.now() - 20)
  f.db.prepare("UPDATE messages SET created_at=? WHERE id='response'").run(Date.now())
  const observe = () => api(member, 'memories/observe-user', { habit: 'verify_changes' })
  await observe()
  const profile = await api(master, 'owner/profile')
  await api(master, 'owner/profile/visibility', {
    operationId: 'no',
    visibility: 'dismiss',
    revision: profile.revision,
    sharingVersion: profile.sharingVersion,
    subject: 'habit:verify_changes'
  })
  expect((await api(master, 'owner/profile')).habits).toEqual([])
  expect(
    f.db.prepare("SELECT 1 FROM profile_choices WHERE subject='habit:verify_changes'").get()
  ).toBeUndefined()
})

it('rebuilds the letter from private paragraph corrections and drops it after forgetting', async () => {
  const { UserProfileService } = await import('../memory/user-profile-service.js')
  const { vi } = await import('vitest')
  const content = 'Use small batches only for code commits.'
  const model = vi.fn(async (prompt: string) => {
    const data = JSON.parse(prompt.split('\n\n').at(-1)!)
    expect(data.memories[0]).toMatchObject({ content, pinned: true, source: 'manual' })
    return {
      sections: [{ id: 'work_style', items: [{ text: content, sources: [data.memories[0].id] }] }]
    }
  })
  const service = new UserProfileService({ db: f.db, memories: f.store, model: () => model })
  service.letter.model = () => async (prompt) => {
    expect(prompt).toContain(content)
    return { portrait: 'You prefer small commits.', collaboration: 'I will keep commits focused.' }
  }
  f.store.setMutationObserver((m) => service.onMemoryMutation(m))
  const { registerProfileRoutes } = await import('./daemon-profile-routes.js')
  const handlers = new Map<string, Parameters<Parameters<typeof registerProfileRoutes>[0]>[2]>()
  registerProfileRoutes(
    (method, path, run) => {
      handlers.set(method + path, run)
    },
    f.db,
    f.store,
    () => {},
    service
  )
  service.start()
  try {
    const c = { req: { query: () => 'en' } } as never
    const receipt = handlers.get('POSTprofile/feedback')!(c, f.desktop, {
      content,
      operationId: 'write',
      title: 'Working together',
      revision: service.view().revision
    }) as { id: string }
    await vi.waitFor(() => expect(service.view().markdown).toContain(content))
    const read = () => handlers.get('GETprofile/letter')!(c, f.desktop, undefined)
    await vi.waitFor(() =>
      expect(read()).toMatchObject({ letter: { portrait: 'You prefer small commits.' } })
    )
    f.store.apply(f.desktop, 'remove', { action: 'forget', id: receipt.id, revision: 1 })
    expect(read()).toMatchObject({ letter: null })
  } finally {
    service.stop()
  }
})
