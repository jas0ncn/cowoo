import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ApprovalOption } from '@cowoo/shared'
import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow
} from '../chat/messages/thread-message-store.js'
import type { ConnectorManager } from '../connectors/connector-manager.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { registerConnectorRoutes } from './daemon-connector-routes.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function setupHarness() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-connector-routes-'))
  tempDirs.push(root)
  const repoPath = join(root, 'repo')
  mkdirSync(repoPath)
  const paths = resolveCowooPaths(join(root, 'data'))
  const database = new CowooDatabase(paths.dbFile)
  const repository = new ProjectRepository(database.db, paths, new AgentMemoryStore(paths))
  const { project, manager } = repository.createProjectWithManager(
    { name: 'Connector Routes', repoPaths: [repoPath], defaultWorkspaceMode: 'local' },
    'claude'
  )
  const thread = repository.createThread({
    projectId: project.id,
    title: 'Connect',
    workspaceMode: 'local'
  })
  const userMsg = createUserMessage(thread.id, manager.id, 'connect feishu', 1000)
  const agentMsg = createStreamingAgentMessage(thread.id, manager.id, 1001)
  insertMessageRow(database.db, userMsg)
  insertMessageRow(database.db, agentMsg)

  return { database, repository, project, manager, thread, agentMsg }
}

function createApp(input: {
  database: CowooDatabase
  caller: {
    projectId: string
    threadId: string
    agentId: string
    sourceMessageId: string
  }
  manager: ConnectorManager
  requestConnectorApproval?: (input: {
    options: ApprovalOption[]
    title: string
    action: string
  }) => Promise<'allow_once' | 'allow_always' | 'deny'>
}) {
  const app = new Hono()
  app.use('/api/*', async (c, next) => {
    c.set('principal', {
      kind: 'agent_turn',
      grant: {
        caller: input.caller,
        browser: false,
        permissionMode: 'auto'
      }
    })
    await next()
  })
  registerConnectorRoutes(app, input.manager, undefined, {
    db: input.database.db,
    requestConnectorApproval: input.requestConnectorApproval
  })
  return app
}

describe('agent connector routes', () => {
  it('delegates pairing and channel management through the gated connector tool path', async () => {
    const { database, project, manager, thread, agentMsg } = setupHarness()
    try {
      const startPairingSession = vi.fn(() => ({
        provider: 'feishu' as const,
        code: '123456',
        expiresAt: Date.now() + 300_000
      }))
      const updateBindingStatus = vi.fn((id: string) => ({
        id,
        provider: 'feishu' as const,
        scope: 'thread' as const,
        projectId: project.id,
        threadId: thread.id,
        groupName: 'Thread Group',
        status: 'active' as const
      }))
      const disconnectBinding = vi.fn(async () => true)
      const connectThreadChannel = vi.fn(async () => ({ id: 'binding-new' }))
      const connectProjectChannel = vi.fn(async () => ({ id: 'binding-project' }))
      const binding = {
        id: 'binding-1',
        provider: 'feishu' as const,
        scope: 'thread' as const,
        projectId: project.id,
        threadId: thread.id,
        groupName: 'Thread Group',
        status: 'active' as const
      }
      const mockManager = {
        connectorRepo: {
          getBindingById: (id: string) => (id === binding.id ? binding : null),
          getThreadBinding: () => binding,
          getProjectBinding: () => null
        },
        startPairingSession,
        updateBindingStatus,
        disconnectBinding,
        connectThreadChannel,
        connectProjectChannel
      } as unknown as ConnectorManager

      const approvalOptions: ApprovalOption[][] = []
      const requestConnectorApproval = vi.fn(async (input: { options: ApprovalOption[] }) => {
        approvalOptions.push(input.options)
        return 'allow_once' as const
      })
      const app = createApp({
        database,
        manager: mockManager,
        caller: {
          projectId: project.id,
          threadId: thread.id,
          agentId: manager.id,
          sourceMessageId: agentMsg.id
        },
        requestConnectorApproval
      })

      const pairRes = await app.request('/api/connectors/feishu/pairing', { method: 'POST' })
      expect(pairRes.status).toBe(200)
      expect(await pairRes.json()).toMatchObject({
        ok: true,
        pairing: { code: '123456' }
      })
      expect(startPairingSession).toHaveBeenCalledWith('feishu')
      expect(approvalOptions[0]?.map((option) => option.kind)).toEqual(['allow_once', 'deny'])

      const patchRes = await app.request('/api/connectors/bindings/binding-1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pause' })
      })
      expect(patchRes.status).toBe(200)
      expect(updateBindingStatus).toHaveBeenCalledWith('binding-1', 'pause')

      const deleteRes = await app.request('/api/connectors/bindings/binding-1', {
        method: 'DELETE'
      })
      expect(deleteRes.status).toBe(200)
      expect(disconnectBinding).toHaveBeenCalledWith('binding-1')

      const crossProjectBinding = { ...binding, id: 'foreign-binding', projectId: 'other' }
      const foreignManager = {
        ...mockManager,
        connectorRepo: {
          getBindingById: (id: string) =>
            id === crossProjectBinding.id ? crossProjectBinding : null
        }
      } as unknown as ConnectorManager
      const foreignApp = createApp({
        database,
        manager: foreignManager,
        caller: {
          projectId: project.id,
          threadId: thread.id,
          agentId: manager.id,
          sourceMessageId: agentMsg.id
        },
        requestConnectorApproval
      })
      const foreignRes = await foreignApp.request('/api/connectors/bindings/foreign-binding', {
        method: 'DELETE'
      })
      expect(foreignRes.status).toBe(403)

      const connectRes = await app.request('/api/connectors/feishu/threads/current/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupName: 'New Group' })
      })
      expect(connectRes.status).toBe(200)
      expect(connectThreadChannel).toHaveBeenCalledWith('feishu', thread.id, 'New Group')

      const connectProjectRes = await app.request(
        '/api/connectors/feishu/projects/current/connect',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ groupName: 'Project Group' })
        }
      )
      expect(connectProjectRes.status).toBe(200)
      expect(connectProjectChannel).toHaveBeenCalledWith('feishu', project.id, 'Project Group')
    } finally {
      database.close()
    }
  })

  it('routes agent bot configuration through startMcpBotAuth and preserves denial handling', async () => {
    const { database, project, manager, thread, agentMsg } = setupHarness()
    try {
      const startMcpBotAuth = vi.fn(async () => ({
        ok: true,
        bot: {
          id: 'b1',
          provider: 'feishu' as const,
          scope: 'agent' as const,
          agentId: manager.id,
          defaultProjectId: null,
          externalAppId: 'cli_123',
          botName: 'Cowoo Bot',
          domain: 'feishu' as const,
          hasSecret: true,
          secretHint: '••••9999',
          status: 'connected' as const,
          enabled: true,
          lastError: null,
          missingRequiredScopes: [],
          missingOptionalScopes: [],
          batchImportJson: null,
          openPlatformUrl: 'https://open.feishu.cn/app/cli_123/auth',
          createdAt: 1,
          updatedAt: 1
        }
      }))
      const mockManager = {
        startMcpBotAuth,
        connectorRepo: {
          getGlobalBot: () => null,
          getAgentBot: () => null
        }
      } as unknown as ConnectorManager
      const app = createApp({
        database,
        manager: mockManager,
        caller: {
          projectId: project.id,
          threadId: thread.id,
          agentId: manager.id,
          sourceMessageId: agentMsg.id
        }
      })

      const res = await app.request('/api/connectors/feishu/auth-sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'agent' })
      })
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({
        ok: true,
        provider: 'feishu',
        scope: 'agent',
        appId: 'cli_123'
      })
      expect(startMcpBotAuth).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'feishu',
          scope: 'agent',
          targetAgentId: manager.id,
          threadId: thread.id,
          messageId: agentMsg.id
        })
      )
    } finally {
      database.close()
    }
  })
})
