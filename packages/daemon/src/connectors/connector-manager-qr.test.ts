import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ConnectorProviderAdapter } from '@cowoo/connector'
import type { DaemonWsEvent } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ConnectorManager } from './connector-manager.js'
import type { ConnectorSecretStore } from './connector-secret-store.js'

it('registers the Chief Bot by QR without creating groups and exposes only its public chat identity', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-chief-qr-'))
  const mount = join(dir, 'repo')
  mkdirSync(mount)
  const paths = resolveCowooPaths(join(dir, 'data'))
  const database = new CowooDatabase(paths.dbFile)
  const repository = new ProjectRepository(database.db, paths, new AgentMemoryStore(paths))
  repository.createProjectWithManager(
    { name: 'Alpha', repoPaths: [mount], defaultWorkspaceMode: 'local' },
    'claude'
  )
  const events: DaemonWsEvent[] = []
  const adapter = {
    provider: 'feishu',
    startQrRegistration: vi.fn(async () => ({
      appId: 'cli_chief',
      appSecret: 'test-private-credential',
      domain: 'feishu',
      scannerOpenId: 'ou_owner'
    })),
    verifyAndEnforceBot: vi.fn(async () => ({
      botName: 'Cowoo Chief',
      botOpenId: 'ou_chief',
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
  const manager = new ConnectorManager({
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
      expect.objectContaining({ appName: 'Cowoo Chief' })
    )
    expect(adapter.createChannel).not.toHaveBeenCalled()
    expect(manager.connectorRepo.listBindings('feishu')).toEqual([])
    const { defaultBot: bot, allowlist } = manager.connectorRepo.getProviderOverview('feishu')
    expect(bot).toMatchObject({ botOpenId: 'ou_chief' })
    expect(allowlist).toContainEqual(
      expect.objectContaining({
        id: 'on_owner',
        source: 'qr_scan',
        verifiedChiefAppId: 'cli_chief'
      })
    )
    expect(bot).not.toHaveProperty('secretCiphertext')
    expect(bot).not.toHaveProperty('appSecret')

    manager.connectorRepo.updateBotState(bot!.id, { botName: 'Legacy Cowoo Bot' })
    adapter.verifyAndEnforceBot.mockResolvedValueOnce({
      botName: 'Legacy Cowoo Bot',
      botOpenId: 'ou_chief',
      domain: 'feishu',
      missingRequiredScopes: [],
      missingOptionalScopes: []
    })
    const session = manager.startQrAuthSession({
      provider: 'feishu',
      scope: 'global',
      existingAppId: 'cli_chief'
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
        existingAppId: 'cli_chief'
      })
    )
    expect(manager.connectorRepo.getProviderOverview('feishu').defaultBot?.botName).toBe(
      'Legacy Cowoo Bot'
    )
    expect(adapter.createChannel).not.toHaveBeenCalled()
  } finally {
    manager.dispose()
    database.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
