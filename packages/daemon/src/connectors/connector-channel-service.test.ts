import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BotCredentials, ConnectorProviderAdapter } from '@cowoo/connector'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ConnectorChannelService } from './connector-channel-service.js'
import { resolveOutboundDestination } from './connector-outbound-dispatch.js'
import { ConnectorRepository } from './connector-repository.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('connector-channel-service thread sync isolation', () => {
  it('blocks standalone group creation only for topic-linked threads while allowing unlinked desktop threads', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cowoo-channel-svc-'))
    tempDirs.push(dir)
    const repoPath = join(dir, 'repo')
    mkdirSync(repoPath)
    const paths = resolveCowooPaths(join(dir, 'data'))
    const database = new CowooDatabase(paths.dbFile)
    const memoryStore = new AgentMemoryStore(paths)
    const repository = new ProjectRepository(database.db, paths, memoryStore)
    const connectorRepo = new ConnectorRepository(database.db)

    const { project } = repository.createProjectWithManager(
      { name: 'delta', repoPaths: [repoPath], defaultWorkspaceMode: 'local' },
      'claude'
    )
    const linkedThread = repository.createThread({
      projectId: project.id,
      title: 'Feishu Topic Thread',
      workspaceMode: 'local'
    })
    const desktopThread = repository.createThread({
      projectId: project.id,
      title: 'Desktop Local Thread',
      workspaceMode: 'local'
    })

    connectorRepo.upsertAllowlistEntry('feishu', {
      id: 'on_owner_1',
      idType: 'union_id',
      source: 'qr_scan'
    })
    const defaultBot = connectorRepo.upsertBot({
      provider: 'feishu',
      scope: 'global',
      agentId: null,
      defaultProjectId: null,
      externalAppId: 'cli_default',
      botName: 'Cowoo Default',
      botOpenId: 'ou_def',
      domain: 'feishu',
      secretCiphertext: 'v1:x',
      secretHint: '••••1111',
      status: 'connected',
      enabled: true,
      lastError: null,
      missingRequiredScopes: [],
      missingOptionalScopes: []
    })

    connectorRepo.createBinding({
      provider: 'feishu',
      scope: 'project',
      projectId: project.id,
      threadId: null,
      externalChatId: 'oc_project_topic',
      chatMode: 'thread',
      groupName: '[Cowoo] delta',
      creatingBotId: defaultBot.id,
      warning: null
    })
    connectorRepo.upsertThreadLink({
      provider: 'feishu',
      externalChatId: 'oc_project_topic',
      externalThreadKey: 'omt_topic_1',
      threadId: linkedThread.id,
      rootMessageId: 'om_root_1',
      lastAddressedAgentId: null
    })

    const mockAdapter = {
      provider: 'feishu',
      createChannel: vi.fn(async (_creds: BotCredentials, input: { name: string }) => ({
        externalChatId: 'oc_standalone_1',
        name: input.name,
        skippedBotAppIds: [],
        botCapReached: false
      }))
    } as unknown as ConnectorProviderAdapter

    const service = new ConnectorChannelService({
      repository,
      connectorRepo,
      listProviderIds: () => ['feishu'],
      getAdapter: () => mockAdapter,
      requireAdapter: () => mockAdapter,
      decryptBotCredentials: async (bot) => ({
        appId: bot.externalAppId,
        appSecret: 'sec',
        domain: 'feishu'
      }),
      disconnectBotStream: vi.fn(),
      invalidateChatMembership: vi.fn(),
      clearThreadRenderer: vi.fn(),
      broadcastOverview: vi.fn()
    })

    const overviewBefore = connectorRepo.getProviderOverview('feishu')
    expect(overviewBefore.topicLinkedThreadIds).toEqual([linkedThread.id])

    // 1. Topic-linked thread MUST be rejected with 409 to prevent duplicate sync.
    await expect(service.connectThreadChannel('feishu', linkedThread.id)).rejects.toMatchObject({
      statusCode: 409
    })

    // 2. Unlinked desktop thread in the same project CAN create its own standalone group.
    const standalone = await service.connectThreadChannel(
      'feishu',
      desktopThread.id,
      '[Cowoo] Desktop Local Thread'
    )
    expect(standalone.scope).toBe('thread')
    expect(standalone.threadId).toBe(desktopThread.id)
    expect(standalone.externalChatId).toBe('oc_standalone_1')
    expect(standalone.chatMode).toBe('chat')

    // 3. Outbound routing keeps both threads strictly isolated.
    const dispatchDeps = {
      repository,
      connectorRepo,
      getAdapter: () => mockAdapter,
      getBotCredentials: async () => ({
        appId: 'cli_default',
        appSecret: 'sec',
        domain: 'feishu' as const
      }),
      botNotInChatCache: new Map<string, number>(),
      now: () => Date.now()
    }
    expect(resolveOutboundDestination(dispatchDeps, linkedThread.id)).toMatchObject({
      receiveId: 'oc_project_topic',
      replyToMessageId: 'om_root_1',
      replyInThread: true
    })
    expect(resolveOutboundDestination(dispatchDeps, desktopThread.id)).toMatchObject({
      receiveId: 'oc_standalone_1'
    })

    database.close()
  })

  it('prefers union_id for group creation and falls back to open_id when only open_id is paired', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cowoo-channel-owner-'))
    tempDirs.push(dir)
    const repoPath = join(dir, 'repo')
    mkdirSync(repoPath)
    const paths = resolveCowooPaths(join(dir, 'data'))
    const database = new CowooDatabase(paths.dbFile)
    const memoryStore = new AgentMemoryStore(paths)
    const repository = new ProjectRepository(database.db, paths, memoryStore)
    const connectorRepo = new ConnectorRepository(database.db)

    const { project } = repository.createProjectWithManager(
      { name: 'omega', repoPaths: [repoPath], defaultWorkspaceMode: 'local' },
      'claude'
    )
    const thread = repository.createThread({
      projectId: project.id,
      title: 'OpenID Fallback Thread',
      workspaceMode: 'local'
    })
    connectorRepo.upsertBot({
      provider: 'feishu',
      scope: 'global',
      agentId: null,
      defaultProjectId: null,
      externalAppId: 'cli_default',
      botName: 'Cowoo Default',
      botOpenId: 'ou_def',
      domain: 'feishu',
      secretCiphertext: 'v1:x',
      secretHint: '••••1111',
      status: 'connected',
      enabled: true,
      lastError: null,
      missingRequiredScopes: [],
      missingOptionalScopes: []
    })

    const createChannel = vi.fn(
      async (
        _creds: BotCredentials,
        input: { name: string; ownerId: string; ownerIdType?: string }
      ) => ({
        externalChatId: `oc_${input.ownerIdType}_${createChannel.mock.calls.length}`,
        name: input.name,
        skippedBotAppIds: [],
        botCapReached: false
      })
    )
    const mockAdapter = { provider: 'feishu', createChannel } as unknown as ConnectorProviderAdapter

    const service = new ConnectorChannelService({
      repository,
      connectorRepo,
      listProviderIds: () => ['feishu'],
      getAdapter: () => mockAdapter,
      requireAdapter: () => mockAdapter,
      decryptBotCredentials: async (bot) => ({
        appId: bot.externalAppId,
        appSecret: 'sec',
        domain: 'feishu'
      }),
      disconnectBotStream: vi.fn(),
      invalidateChatMembership: vi.fn(),
      clearThreadRenderer: vi.fn(),
      broadcastOverview: vi.fn()
    })

    // 1. Empty allowlist still fails closed.
    await expect(service.connectProjectChannel('feishu', project.id)).rejects.toThrow(
      'No paired owner found'
    )

    // 2. Allowlist with only open_id falls back cleanly to ownerIdType='open_id'.
    connectorRepo.upsertAllowlistEntry('feishu', {
      id: 'ou_qr_owner',
      idType: 'open_id',
      source: 'qr_scan'
    })
    await service.connectProjectChannel('feishu', project.id, '[Cowoo] omega')
    expect(createChannel).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ ownerId: 'ou_qr_owner', ownerIdType: 'open_id' })
    )

    // 3. Once union_id is present, channel creation prefers union_id over open_id.
    connectorRepo.upsertAllowlistEntry('feishu', {
      id: 'on_cross_app_owner',
      idType: 'union_id',
      source: 'pairing_code'
    })
    await service.connectThreadChannel('feishu', thread.id, '[Cowoo] OpenID Fallback Thread')
    expect(createChannel).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ ownerId: 'on_cross_app_owner', ownerIdType: 'union_id' })
    )

    database.close()
  })
})
