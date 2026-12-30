import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Hono } from 'hono'
import {
  AGENT_ROUTE_POLICIES,
  evaluateAgentRouteAccess,
  listPermittedCapabilities,
  matchAgentRoutePolicy,
  resolveScopedParam,
  type AgentPolicyEvalContext
} from './agent-route-policy.js'
import { TurnCredentials } from './turn-credentials.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { configureDaemonMiddleware } from '../server/daemon-route-helpers.js'
import {
  registerAgentRoutePolicyMiddleware,
  registerCliContextRoutes
} from '../server/daemon-cli-context-routes.js'
import { registerConnectorRoutes } from '../server/daemon-connector-routes.js'
import { startDaemonServer } from '../server/daemon-http-server.js'

const tempDirs: string[] = []

function makeTempHome(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('TurnCredentials & Agent Route Policy Engine', () => {
  it('issues, resolves, and revokes turn credentials on abort', () => {
    const credentials = new TurnCredentials()
    const controller = new AbortController()
    const caller = {
      projectId: 'proj-1',
      threadId: 'thread-1',
      agentId: 'agent-1',
      sourceMessageId: 'msg-1'
    }

    const token = credentials.issue(caller, true, controller.signal, {
      permissionMode: 'ask',
      origin: {
        provider: 'feishu',
        externalMessageId: 'om_1',
        externalChatId: 'oc_1',
        senderTrustTier: 'collaborator'
      }
    })

    const grant = credentials.resolve(token)
    expect(grant).not.toBeNull()
    expect(grant?.caller).toEqual(caller)
    expect(grant?.browser).toBe(true)
    expect(grant?.permissionMode).toBe('ask')
    expect(grant?.origin?.senderTrustTier).toBe('collaborator')

    controller.abort()
    expect(credentials.resolve(token)).toBeNull()
  })

  it('matches route patterns and resolves current/me aliases while blocking spoofing', () => {
    const matched = matchAgentRoutePolicy('PUT', '/api/agents/me/memory/topics/api-client')
    expect(matched?.policy.capabilityId).toBe('memory.write')
    expect(matched?.params).toEqual({ agentId: 'me', topic: 'api-client' })

    const caller = {
      projectId: 'p1',
      threadId: 't1',
      agentId: 'a1',
      sourceMessageId: 'm1'
    }
    expect(resolveScopedParam(caller, 'project', 'current')).toEqual({ ok: true, value: 'p1' })
    expect(resolveScopedParam(caller, 'project', 'p1')).toEqual({ ok: true, value: 'p1' })
    expect(resolveScopedParam(caller, 'project', 'p2').ok).toBe(false)

    expect(resolveScopedParam(caller, 'thread', 'current')).toEqual({ ok: true, value: 't1' })
    expect(resolveScopedParam(caller, 'thread', 't2').ok).toBe(false)

    expect(resolveScopedParam(caller, 'agent', 'me')).toEqual({ ok: true, value: 'a1' })
    expect(resolveScopedParam(caller, 'agent', 'a2').ok).toBe(false)
  })

  it('evaluates role, collaborator, remote origin, hidden thread, and conditional visibility', () => {
    const baseCtx: AgentPolicyEvalContext = {
      caller: { projectId: 'p1', threadId: 't1', agentId: 'a1', sourceMessageId: 'm1' },
      permissionMode: 'auto',
      browserEnabled: true,
      isManager: false,
      isDirect: false,
      isHidden: false,
      isCollaborator: false,
      isRemoteOrigin: false,
      isActiveTurn: true,
      isHumanTriggered: true,
      hasAttachments: false,
      hasAuthorizedSessions: false
    }

    const memberCaps = listPermittedCapabilities(baseCtx)
    expect(memberCaps).toContain('thread.send')
    expect(memberCaps).toContain('memory.write')
    expect(memberCaps).not.toContain('agent.create')
    expect(memberCaps).not.toContain('work.project')
    expect(memberCaps).not.toContain('connector.connect_project')
    expect(memberCaps).not.toContain('attachment.list')
    expect(memberCaps).not.toContain('session.read')

    const leadCaps = listPermittedCapabilities({
      ...baseCtx,
      isManager: true,
      hasAttachments: true,
      hasAuthorizedSessions: true
    })
    expect(leadCaps).toContain('agent.create')
    expect(leadCaps).toContain('work.project')
    expect(leadCaps).toContain('connector.connect_project')
    expect(leadCaps).toContain('attachment.list')
    expect(leadCaps).toContain('session.read')

    const collabCaps = listPermittedCapabilities({ ...baseCtx, isCollaborator: true })
    expect(collabCaps).not.toContain('memory.list')
    expect(collabCaps).not.toContain('memory.read')
    expect(collabCaps).not.toContain('memory.write')
    expect(collabCaps).not.toContain('automation.create')
    expect(collabCaps).not.toContain('browser.tabs')

    const hiddenCaps = listPermittedCapabilities({
      ...baseCtx,
      isHidden: true,
      nativeGroupBotId: 'bot-1'
    })
    expect(hiddenCaps).toContain('thread.send')
    expect(hiddenCaps).toContain('channel.history')
    expect(hiddenCaps).not.toContain('thread.create')
    expect(hiddenCaps).not.toContain('worktree.setup')
    expect(hiddenCaps).not.toContain('discussion.start')
    expect(hiddenCaps).not.toContain('work.mine')

    const remoteCheck = evaluateAgentRouteAccess(
      AGENT_ROUTE_POLICIES['POST /api/connectors/:provider/pairing']!,
      { ...baseCtx, isRemoteOrigin: true }
    )
    expect(remoteCheck.allowed).toBe(false)
  })

  it('enforces default-deny, scope isolation, hidden-thread rules, and /api/cli/context on a live daemon', async () => {
    const home = makeTempHome('cowoo-policy-daemon-')
    const turnCredentials = new TurnCredentials()
    const daemon = await startDaemonServer({ cowooHome: home, turnCredentials })

    try {
      const baseUrl = `http://${daemon.host}:${daemon.port}`
      const api = async (path: string, method: string, bearer: string, body?: unknown) =>
        fetch(`${baseUrl}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${bearer}`,
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {})
        })

      // Seed a project, two agents (manager + member), a visible thread, and a hidden thread.
      const repoDir = makeTempHome('cowoo-policy-repo-')
      mkdirSync(join(repoDir, 'apps', 'web'), { recursive: true })
      mkdirSync(join(repoDir, 'workspaces', 'q2'), { recursive: true })
      const createProjRes = await api('/api/projects', 'POST', daemon.token, {
        name: 'PolicyTest',
        repoPaths: [repoDir],
        defaultWorkspaceMode: 'local'
      })
      expect(createProjRes.status).toBe(201)
      const { project } = (await createProjRes.json()) as {
        project: { id: string; managerAgentId: string }
      }
      const leadId = project.managerAgentId

      const createMemberRes = await api(
        `/api/projects/${project.id}/agents`,
        'POST',
        daemon.token,
        {
          name: 'Worker',
          scopeSummary: 'Implements features',
          engine: 'claude'
        }
      )
      expect(createMemberRes.status).toBe(201)
      const { agent: member } = (await createMemberRes.json()) as { agent: { id: string } }

      const createThreadRes = await api(
        `/api/projects/${project.id}/threads`,
        'POST',
        daemon.token,
        { title: 'Task 1' }
      )
      expect(createThreadRes.status).toBe(201)
      const { thread } = (await createThreadRes.json()) as { thread: { id: string } }

      // Insert a hidden Feishu thread and streaming agent anchor directly in SQLite.
      const paths = resolveCowooPaths(home)
      const db = new CowooDatabase(paths.dbFile).db
      const hiddenThreadId = 'hidden-feishu-thread'
      const now = Date.now()
      db.prepare(
        `INSERT INTO threads (id, project_id, title, workspace_mode, hidden, status, created_at, updated_at)
         VALUES (?, ?, 'Feishu Group', 'local', 1, 'idle', ?, ?)`
      ).run(hiddenThreadId, project.id, now, now)
      const userMsgId = 'u-1'
      const leadMsgId = 'a-lead-1'
      const memberMsgId = 'a-member-1'
      const hiddenMsgId = 'a-hidden-1'
      db.prepare(
        `INSERT INTO messages (id, thread_id, sender_type, content, status, created_at, turn_anchor)
         VALUES (?, ?, 'user', 'go', 'done', ?, 0)`
      ).run(userMsgId, thread.id, now - 10)
      db.prepare(
        `INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, content, status, created_at, turn_anchor)
         VALUES (?, ?, 'agent', ?, '', 'streaming', ?, 1)`
      ).run(leadMsgId, thread.id, leadId, now)
      db.prepare(
        `INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, content, status, created_at, turn_anchor)
         VALUES (?, ?, 'agent', ?, '', 'streaming', ?, 1)`
      ).run(memberMsgId, thread.id, member.id, now)
      db.prepare(
        `INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, content, status, created_at, turn_anchor)
         VALUES (?, ?, 'agent', ?, '', 'streaming', ?, 1)`
      ).run(hiddenMsgId, hiddenThreadId, member.id, now)
      db.close()

      const leadAbort = new AbortController()
      const leadToken = turnCredentials.issue(
        { projectId: project.id, threadId: thread.id, agentId: leadId, sourceMessageId: leadMsgId },
        true,
        leadAbort.signal
      )
      const memberToken = turnCredentials.issue(
        {
          projectId: project.id,
          threadId: thread.id,
          agentId: member.id,
          sourceMessageId: memberMsgId
        },
        false,
        new AbortController().signal
      )
      const hiddenToken = turnCredentials.issue(
        {
          projectId: project.id,
          threadId: hiddenThreadId,
          agentId: member.id,
          sourceMessageId: hiddenMsgId
        },
        false,
        new AbortController().signal,
        {
          origin: {
            provider: 'feishu',
            externalMessageId: 'om_h1',
            externalChatId: 'oc_h1',
            nativeGroupBotId: 'bot-h1',
            senderTrustTier: 'owner'
          }
        }
      )

      // 1. Default-deny on unallowlisted Desktop/Admin endpoints (even for Lead!).
      for (const [method, path, body] of [
        ['POST', '/api/interactions/req-1/respond', { kind: 'approval', decision: 'allow_once' }],
        ['POST', '/api/handoffs/h-1/approve', {}],
        ['GET', '/api/settings/engines', undefined],
        ['GET', `/api/threads/${thread.id}/discussions/history/messages`, undefined],
        ['PATCH', `/api/agents/${member.id}/archive`, { archived: true }],
        ['PATCH', '/api/browser/settings', { agentMcpEnabled: true }],
        ['DELETE', `/api/projects/${project.id}`, undefined]
      ] as const) {
        const res = await api(path, method, leadToken, body)
        expect(res.status, `${method} ${path} must be 403 for agent_turn`).toBe(403)
      }

      // 2. Non-Lead cannot call Lead-only endpoints, Lead passes policy gate.
      expect(
        (
          await api(`/api/projects/${project.id}/agents`, 'POST', memberToken, {
            name: 'Rogue',
            scopeSummary: 'x',
            engine: 'claude'
          })
        ).status
      ).toBe(403)
      expect((await api(`/api/projects/${project.id}/agents`, 'GET', memberToken)).status).toBe(200)

      // 3. Scope anti-spoofing: accessing another agent's memory or another project is 403, while `me` / `current` works.
      expect((await api(`/api/agents/${leadId}/memory`, 'GET', memberToken)).status).toBe(403)
      expect((await api('/api/agents/me/memory', 'GET', memberToken)).status).toBe(200)
      expect((await api('/api/projects/other-proj/threads', 'GET', memberToken)).status).toBe(403)
      expect((await api('/api/projects/current/threads', 'GET', memberToken)).status).toBe(200)

      // 3b. Read-only project.subdirs allows `current` and filtering for agent_turn, blocks cross-project & hidden Feishu groups.
      for (const path of [
        '/api/projects/current/local-workspace/resolve',
        '/api/projects/resolve-folder-drop'
      ]) {
        expect((await api(path, 'POST', memberToken)).status).toBe(403)
      }
      const subdirsRes = await api('/api/projects/current/subdirectories?q=web', 'GET', memberToken)
      expect(subdirsRes.status).toBe(200)
      const subdirsPayload = (await subdirsRes.json()) as {
        subdirectories: Array<{ subpath: string }>
      }
      expect(subdirsPayload.subdirectories.map((d) => d.subpath)).toEqual(['apps/web'])
      expect(
        (await api('/api/projects/other-proj/subdirectories', 'GET', memberToken)).status
      ).toBe(403)
      expect((await api('/api/projects/current/subdirectories', 'GET', hiddenToken)).status).toBe(
        403
      )
      expect(
        (
          await api('/api/projects/current/threads', 'POST', hiddenToken, {
            title: 'Hidden Create'
          })
        ).status
      ).toBe(403)

      // 4. GET /api/cli/context reflects caller permissions accurately.
      const masterCtx = await (await api('/api/cli/context', 'GET', daemon.token)).json()
      expect(masterCtx.principal).toBe('master')
      expect(masterCtx.capabilities).toContain('agent.create')

      const leadCtx = await (await api('/api/cli/context', 'GET', leadToken)).json()
      expect(leadCtx.principal).toBe('agent_turn')
      expect(leadCtx.isManager).toBe(true)
      expect(leadCtx.capabilities).toContain('agent.create')
      expect(leadCtx.capabilities).toContain('work.project')

      const memberCtx = await (await api('/api/cli/context', 'GET', memberToken)).json()
      expect(memberCtx.isManager).toBe(false)
      expect(memberCtx.capabilities).toContain('project.subdirs')
      expect(memberCtx.capabilities).not.toContain('agent.create')
      expect(memberCtx.capabilities).not.toContain('work.project')
      expect(memberCtx.capabilities).not.toContain('connector.connect_project')

      const hiddenCtx = await (await api('/api/cli/context', 'GET', hiddenToken)).json()
      expect(hiddenCtx.isHidden).toBe(true)
      expect(hiddenCtx.capabilities).toContain('channel.history')
      expect(hiddenCtx.capabilities).toContain('thread.send')
      expect(hiddenCtx.capabilities).not.toContain('project.subdirs')
      expect(hiddenCtx.capabilities).not.toContain('worktree.setup')

      // 5. Hidden thread guard: master gets 404; scoped agent_turn is governed by AGENT_ROUTE_POLICIES.
      expect(
        (await api(`/api/threads/${hiddenThreadId}/messages`, 'GET', daemon.token)).status
      ).toBe(404)
      expect(
        (await api(`/api/threads/${hiddenThreadId}/worktrees`, 'POST', hiddenToken, {})).status
      ).toBe(403)

      // 6. AbortSignal immediately revokes token to 401.
      leadAbort.abort()
      expect((await api('/api/cli/context', 'GET', leadToken)).status).toBe(401)
    } finally {
      await daemon.close()
    }
  })

  it('triggers requestLocalApproval in ask mode for in_ask_mode mutations', async () => {
    const home = makeTempHome('cowoo-ask-policy-')
    const repoDir = makeTempHome('cowoo-ask-repo-')
    const paths = resolveCowooPaths(home)
    const database = new CowooDatabase(paths.dbFile)
    const memoryStore = new AgentMemoryStore(paths)
    const repository = new ProjectRepository(database.db, paths, memoryStore)
    const project = repository.createProject({
      name: 'AskProj',
      repoPaths: [repoDir],
      defaultWorkspaceMode: 'local'
    })
    const thread = repository.createThread({ projectId: project.id, title: 'T' })
    const agent = repository.listProjectAgents(project.id)[0]!
    const credentials = new TurnCredentials()
    const token = credentials.issue(
      {
        projectId: project.id,
        threadId: thread.id,
        agentId: agent.id,
        sourceMessageId: 'm-ask'
      },
      false,
      new AbortController().signal,
      { permissionMode: 'ask' }
    )

    database.db
      .prepare(`INSERT INTO messages(id,thread_id,sender_type,sender_agent_id,status,created_at)
      VALUES ('ask-user',?,'user',NULL,'done',1),('m-ask',?,'agent',?,'streaming',2)`)
      .run(thread.id, thread.id, agent.id)
    let approvalCalls = 0
    let decision: 'allow_once' | 'deny' = 'deny'
    const app = new Hono()
    configureDaemonMiddleware(app, 'master-token', credentials)
    registerAgentRoutePolicyMiddleware(app, {
      db: database.db,
      requestLocalApproval: async () => {
        approvalCalls += 1
        return decision
      }
    })
    registerCliContextRoutes(app, { db: database.db })
    app.get('/api/projects/:projectId/subdirectories', (c) => c.json({ subdirectories: [] }))
    app.put('/api/agents/:agentId/memory/topics/:topic', (c) => c.json({ ok: true }))

    // Read-only project.subdirs does NOT trigger ask-mode approval (even in direct chats).
    const readSubdirs = await app.request('/api/projects/current/subdirectories', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(readSubdirs.status).toBe(200)
    expect(approvalCalls).toBe(0)

    const denied = await app.request('/api/agents/me/memory/topics/notes', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(denied.status).toBe(403)
    expect(approvalCalls).toBe(1)

    decision = 'allow_once'
    const allowed = await app.request('/api/agents/me/memory/topics/notes', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(allowed.status).toBe(200)
    expect(approvalCalls).toBe(2)

    database.close()
  })

  it('enforces approval: always in auto mode, fails closed without approval host, scopes bindings, and hides WeChat overview from agents', async () => {
    const home = makeTempHome('cowoo-approval-always-')
    const paths = resolveCowooPaths(home)
    const database = new CowooDatabase(paths.dbFile)
    const repository = new ProjectRepository(database.db, paths, new AgentMemoryStore(paths))
    const { project, manager } = repository.createProjectWithManager({
      name: 'ApprovalProject',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    const thread = repository.createThread({ projectId: project.id, title: 'Auto' })
    const now = Date.now()
    database.db
      .prepare(
        `INSERT INTO messages(id,thread_id,sender_type,sender_agent_id,status,created_at)
         VALUES ('u-auto',?,'user',NULL,'done',?),('a-auto',?,'agent',?,'streaming',?)`
      )
      .run(thread.id, now - 10, thread.id, manager.id, now)

    const credentials = new TurnCredentials()
    const abort = new AbortController()
    const token = credentials.issue(
      {
        projectId: project.id,
        threadId: thread.id,
        agentId: manager.id,
        sourceMessageId: 'a-auto'
      },
      false,
      abort.signal,
      { permissionMode: 'auto' }
    )
    const fakeConnectorManager = {
      listProviders: () => [],
      connectorRepo: {
        getBindingById: (id: string) =>
          id === 'b-other'
            ? { id, projectId: 'other-project', scope: 'project', threadId: null }
            : id === 'b-other-thread'
              ? { id, projectId: project.id, scope: 'thread', threadId: 'other-thread' }
              : null
      },
      updateBindingStatus: () => {
        throw new Error('should not be called')
      },
      disconnectBinding: async () => {
        throw new Error('should not be called')
      }
    }
    const fakeWeixinManager = {
      getOverview: () => ({ provider: 'weixin', status: 'connected' })
    }

    const noApprovalApp = new Hono()
    configureDaemonMiddleware(noApprovalApp, 'master-token', credentials)
    registerAgentRoutePolicyMiddleware(noApprovalApp, { db: database.db })
    registerConnectorRoutes(
      noApprovalApp,
      fakeConnectorManager as never,
      fakeWeixinManager as never
    )

    const failClosed = await noApprovalApp.request('/api/connectors/bindings/b-other', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pause' })
    })
    expect(failClosed.status).toBe(403)

    const agentConnectors = await noApprovalApp.request('/api/connectors', {
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(agentConnectors.status).toBe(200)
    expect(await agentConnectors.json()).not.toHaveProperty('weixin')

    const masterConnectors = await noApprovalApp.request('/api/connectors', {
      headers: { Authorization: 'Bearer master-token' }
    })
    expect(masterConnectors.status).toBe(200)
    expect(await masterConnectors.json()).toHaveProperty('weixin')

    let asked = 0
    const approvalApp = new Hono()
    configureDaemonMiddleware(approvalApp, 'master-token', credentials)
    registerAgentRoutePolicyMiddleware(approvalApp, {
      db: database.db,
      requestLocalApproval: async () => {
        asked += 1
        return 'allow_once'
      }
    })
    registerConnectorRoutes(approvalApp, fakeConnectorManager as never, fakeWeixinManager as never)
    const crossProject = await approvalApp.request('/api/connectors/bindings/b-other', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pause' })
    })
    expect(asked).toBe(1)
    expect(crossProject.status).toBe(403)

    const crossThread = await approvalApp.request('/api/connectors/bindings/b-other-thread', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(crossThread.status).toBe(403)

    database.close()
  })
})
