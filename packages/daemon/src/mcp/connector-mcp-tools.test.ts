import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ApprovalOption } from '@cowoo/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConnectorManager } from '../connectors/connector-manager.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow
} from '../chat/messages/thread-message-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import {
  CONNECTOR_MUTATING_MCP_TOOLS,
  CONNECTOR_READONLY_MCP_TOOLS,
  executeConnectorMcpTool
} from './connector-mcp-tools.js'
import { ALWAYS_AUTO_APPROVE_COWOO_TOOLS, buildCowooMcpStdioSpec } from './cowoo-mcp-launcher.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('connector-mcp-tools security gates', () => {
  it('places only read-only connector tools in autoApproveTools and excludes all 5 mutating tools', () => {
    for (const tool of CONNECTOR_READONLY_MCP_TOOLS) {
      expect(ALWAYS_AUTO_APPROVE_COWOO_TOOLS).toContain(tool)
    }

    const spec = buildCowooMcpStdioSpec({
      url: 'http://127.0.0.1:4321',
      bearerToken: 'tok',
      projectId: 'p1',
      threadId: 't1',
      agentId: 'a1',
      sourceMessageId: 'm1'
    })

    for (const readonlyTool of CONNECTOR_READONLY_MCP_TOOLS) {
      expect(spec.autoApproveTools).toContain(readonlyTool)
      expect(spec.alwaysAutoApproveTools).toContain(readonlyTool)
    }
    for (const mutatingTool of CONNECTOR_MUTATING_MCP_TOOLS) {
      expect(spec.autoApproveTools).not.toContain(mutatingTool)
      expect(spec.alwaysAutoApproveTools).not.toContain(mutatingTool)
    }
  })

  it('rejects plaintext app_secret in configure_connector_bot and enforces local QR interaction + Allow once/Deny only', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cowoo-mcp-conn-'))
    tempDirs.push(dir)
    const repoPath = join(dir, 'repo')
    mkdirSync(repoPath)
    const paths = resolveCowooPaths(join(dir, 'data'))
    const database = new CowooDatabase(paths.dbFile)
    const memoryStore = new AgentMemoryStore(paths)
    const repository = new ProjectRepository(database.db, paths, memoryStore)
    const { project, manager: managerAgent } = repository.createProjectWithManager(
      { name: 'proj', repoPaths: [repoPath], defaultWorkspaceMode: 'local' },
      'claude'
    )
    const thread = project
      ? repository.createThread({ projectId: project.id, title: 'T', workspaceMode: 'local' })
      : null

    const userMsg = createUserMessage(thread!.id, managerAgent.id, 'connect feishu', 1000)
    const agentMsg = createStreamingAgentMessage(thread!.id, managerAgent.id, 1001)
    insertMessageRow(database.db, userMsg)
    insertMessageRow(database.db, agentMsg)

    const startMcpBotAuth = vi.fn(async () => ({
      ok: true,
      bot: {
        id: 'b1',
        provider: 'feishu' as const,
        scope: 'global' as const,
        agentId: null,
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

    const startPairingSession = vi.fn(() => ({
      provider: 'feishu' as const,
      code: '123456',
      expiresAt: Date.now() + 300_000
    }))

    const mockManager = {
      connectorRepo: {
        getGlobalBot: () => null,
        getAgentBot: () => null,
        getProjectBinding: () => null,
        getThreadBinding: () => null,
        getBindingById: () => null
      },
      startMcpBotAuth,
      startPairingSession
    } as unknown as ConnectorManager

    const approvalOptionsSeen: ApprovalOption[][] = []
    const requestConnectorApproval = vi.fn(async (input: { options: ApprovalOption[] }) => {
      approvalOptionsSeen.push(input.options)
      return 'allow_once' as const
    })

    const caller = {
      projectId: project.id,
      threadId: thread!.id,
      agentId: managerAgent.id,
      sourceMessageId: agentMsg.id
    }

    // 1. Plaintext app_secret MUST be rejected by strict Zod schema.
    const rejected = await executeConnectorMcpTool(
      { db: database.db, connectorManager: mockManager, requestConnectorApproval },
      caller,
      'configure_connector_bot',
      { provider: 'feishu', scope: 'global', app_secret: 'sec_plaintext_bad' }
    )
    expect(rejected.isError).toBe(true)
    expect(startMcpBotAuth).not.toHaveBeenCalled()

    // 2. Valid desktop call triggers startMcpBotAuth and returns strictly sanitized output.
    const ok = await executeConnectorMcpTool(
      { db: database.db, connectorManager: mockManager, requestConnectorApproval },
      caller,
      'configure_connector_bot',
      { provider: 'feishu', scope: 'global' }
    )
    expect(ok.isError).toBe(false)
    expect(startMcpBotAuth).toHaveBeenCalledTimes(1)
    expect(ok.content[0]?.text).not.toContain('secret')

    // 3. start_connector_pairing asks local approval with ONLY Allow once & Deny (NO allow_session).
    const pairingRes = await executeConnectorMcpTool(
      { db: database.db, connectorManager: mockManager, requestConnectorApproval },
      caller,
      'start_connector_pairing',
      { provider: 'feishu' }
    )
    expect(pairingRes.isError).toBe(false)
    expect(approvalOptionsSeen[0]?.map((o) => o.kind)).toEqual(['allow_once', 'deny'])

    // 4. Remote Feishu-origin turn is strictly blocked from configure_connector_bot, pairing, and disconnect.
    const remoteUserMsg = createUserMessage(
      thread!.id,
      managerAgent.id,
      'configure bot from feishu',
      2000,
      [],
      [],
      [managerAgent.id],
      { provider: 'feishu', externalMessageId: 'om_remote_1', externalChatId: 'oc_1' }
    )
    const remoteAgentMsg = createStreamingAgentMessage(thread!.id, managerAgent.id, 2001)
    insertMessageRow(database.db, remoteUserMsg)
    insertMessageRow(database.db, remoteAgentMsg)

    const remoteCaller = { ...caller, sourceMessageId: remoteAgentMsg.id }
    for (const [tool, args] of [
      ['configure_connector_bot', { provider: 'feishu', scope: 'global' }],
      ['start_connector_pairing', { provider: 'feishu' }],
      ['manage_channel_binding', { provider: 'feishu', action: 'disconnect' }]
    ] as const) {
      const blocked = await executeConnectorMcpTool(
        { db: database.db, connectorManager: mockManager, requestConnectorApproval },
        remoteCaller,
        tool,
        args
      )
      expect(blocked.isError).toBe(true)
      expect(blocked.content[0]?.text).toContain('cannot be initiated from a remote chat turn')
    }

    database.close()
  })
})
