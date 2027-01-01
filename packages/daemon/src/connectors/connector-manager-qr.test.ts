import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ConnectorProviderAdapter } from '@cowoo/connector'
import type { WooDirectOwner, DaemonWsEvent } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ConnectorManager } from './connector-manager.js'
import type { ConnectorSecretStore } from './connector-secret-store.js'

it('registers the Woo Bot by QR without creating groups and exposes only its public chat identity', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-woo-qr-'))
  const mount = join(dir, 'repo')
  mkdirSync(mount)
  const paths = resolveCowooPaths(join(dir, 'data'))
  const database = new CowooDatabase(paths.dbFile)
  const repository = new ProjectRepository(database.db, paths, new AgentMemoryStore(paths))
  const { manager: lead } = repository.createProjectWithManager(
    { name: 'Alpha', repoPaths: [mount], defaultWorkspaceMode: 'local' },
    'claude'
  )
  const events: DaemonWsEvent[] = []
  const adapter = {
    provider: 'feishu',
    startQrRegistration: vi.fn(async () => ({
      appId: 'cli_woo',
      appSecret: 'test-private-credential',
      domain: 'feishu',
      scannerOpenId: 'ou_owner'
    })),
    verifyAndEnforceBot: vi.fn(async () => ({
      botName: 'Woo',
      botOpenId: 'ou_woo',
      domain: 'feishu',
      missingRequiredScopes: [],
      missingOptionalScopes: []
    })),
    resolveUserIdentity: vi.fn(async () => ({ unionId: 'on_owner' })),
    connectBotStream: vi.fn(async () => ({ close: vi.fn() })),
    createChannel: vi.fn()
  } satisfies Partial<ConnectorProviderAdapter>
  const secretStore = {
    encrypt: vi.fn(async () => 'test-encrypted-value'),
    decrypt: vi.fn(async () => 'test-private-credential')
  } as unknown as ConnectorSecretStore
  let owner: WooDirectOwner | undefined
  const manager = new ConnectorManager({
    wooDirect: {
      getOwner: () => owner,
      setOwner: async (_, value) => {
        owner = value
      },
      submitMessage: vi.fn()
    },
    db: database.db,
    paths,
    repository,
    secretStore,
    providers: [adapter as unknown as ConnectorProviderAdapter],
    turnRunner: {} as ThreadTurnRunner,
    broadcast: (event) => events.push(event)
  })
  try {
    manager.startQrAuthSession({ provider: 'feishu', scope: 'global' })
    await vi.waitFor(() =>
      expect(events).toContainEqual(
        expect.objectContaining({
          kind: 'connector_auth_session_updated',
          session: expect.objectContaining({ status: 'completed' })
        })
      )
    )
    expect(adapter.startQrRegistration).toHaveBeenCalledWith(
      expect.objectContaining({
        appName: 'Woo',
        appDescription: 'Woo — personal assistant and synced Feishu channels'
      })
    )
    expect(adapter.createChannel).not.toHaveBeenCalled()
    expect(manager.connectorRepo.listBindings('feishu')).toEqual([])
    const { defaultBot: bot, allowlist } = manager.connectorRepo.getProviderOverview('feishu')
    expect(bot).toMatchObject({ botOpenId: 'ou_woo' })
    expect(allowlist).toContainEqual(
      expect.objectContaining({
        id: 'on_owner',
        source: 'qr_scan',
        verifiedWooAppId: 'cli_woo'
      })
    )
    expect(bot).not.toHaveProperty('secretCiphertext')
    expect(bot).not.toHaveProperty('appSecret')

    expect(owner).toMatchObject({ id: 'on_owner', appId: 'cli_woo', botId: bot!.id })
    adapter.resolveUserIdentity.mockResolvedValueOnce({ unionId: 'on_second' })
    manager.connectorRepo.updateBotState(bot!.id, { botName: 'Legacy Cowoo Bot' })
    adapter.verifyAndEnforceBot.mockResolvedValueOnce({
      botName: 'Legacy Cowoo Bot',
      botOpenId: 'ou_woo',
      domain: 'feishu',
      missingRequiredScopes: [],
      missingOptionalScopes: []
    })
    const session = manager.startQrAuthSession({
      provider: 'feishu',
      scope: 'global',
      existingAppId: 'cli_woo'
    })
    await vi.waitFor(() =>
      expect(events).toContainEqual(
        expect.objectContaining({
          kind: 'connector_auth_session_updated',
          session: expect.objectContaining({ sessionId: session.sessionId, status: 'completed' })
        })
      )
    )
    expect(adapter.startQrRegistration).toHaveBeenLastCalledWith(
      expect.objectContaining({
        appName: 'Legacy Cowoo Bot',
        existingAppId: 'cli_woo'
      })
    )
    expect(manager.connectorRepo.getProviderOverview('feishu').defaultBot?.botName).toBe(
      'Legacy Cowoo Bot'
    )
    expect(adapter.createChannel).not.toHaveBeenCalled()

    expect(owner?.id).toBe('on_owner')
    const register = async (appId: string, agentId?: string, existingAppId?: string) => {
      adapter.startQrRegistration.mockResolvedValueOnce({
        appId,
        appSecret: 'fixture',
        domain: 'feishu',
        scannerOpenId: 'ou_new'
      })
      adapter.resolveUserIdentity.mockResolvedValueOnce({ unionId: 'on_' + appId })
      const auth = manager.startQrAuthSession({
        provider: 'feishu',
        scope: agentId ? 'agent' : 'global',
        agentId,
        existingAppId
      })
      await vi.waitFor(() =>
        expect(
          events.some(
            (e) =>
              e.kind === 'connector_auth_session_updated' &&
              e.session.sessionId === auth.sessionId &&
              e.session.status === 'completed'
          )
        ).toBe(true)
      )
    }
    await register('cli_project', lead.id)
    expect(adapter.startQrRegistration).toHaveBeenLastCalledWith(
      expect.objectContaining({ appName: 'Alpha ' + lead.name })
    )
    await register('cli_project', lead.id, 'cli_project')
    expect(adapter.startQrRegistration).toHaveBeenLastCalledWith(
      expect.objectContaining({ appName: 'Woo' })
    )
    const global = repository.createAgent({
      scope: 'global',
      projectId: null,
      name: 'Auditor',
      engine: 'claude',
      model: null,
      config: {}
    })
    await register('cli_auditor', global.id)
    expect(adapter.startQrRegistration).toHaveBeenLastCalledWith(
      expect.objectContaining({ appName: 'Cowoo Auditor' })
    )
    await manager.reconcileLegacyWooBinding()
    expect(
      manager.connectorRepo
        .ensureProvider('feishu')
        .allowlist.find((e) => e.id === 'on_cli_project')?.verifiedWooAppId
    ).not.toBe('cli_woo')
    expect(owner?.id).toBe('on_owner')
    await register('cli_new')
    expect(owner).toMatchObject({ appId: 'cli_new', id: 'on_cli_new' })
    const id = owner!.botId
    await manager.updateBot('feishu', id, { enabled: false })
    await manager.reconcileLegacyWooBinding()
    expect(owner?.id).toBe('on_cli_new')
    await manager.updateBot('feishu', id, { enabled: true })
    expect(manager.connectorRepo.canSelectWooDirectOwner('feishu', owner!)).toBe(true)
    manager.removeAllowlistEntry('feishu', 'on_cli_new')
    expect(manager.connectorRepo.canSelectWooDirectOwner('feishu', owner!)).toBe(false)
    await manager.reconcileLegacyWooBinding()
    expect(owner?.id).toBe('on_cli_new')
    await register('cli_new', undefined, 'cli_new')
    await manager.deleteBot('feishu', id)
    expect(owner).toBeUndefined()
    await manager.connectBotManually({
      provider: 'feishu',
      scope: 'global',
      appId: 'cli_new',
      appSecret: 'fixture'
    })
    expect(owner?.id).toBe('on_cli_new')
    await manager.connectBotManually({
      provider: 'feishu',
      scope: 'global',
      appId: 'cli_empty',
      appSecret: 'fixture'
    })
    expect(owner).toBeUndefined()
  } finally {
    manager.dispose()
    database.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
