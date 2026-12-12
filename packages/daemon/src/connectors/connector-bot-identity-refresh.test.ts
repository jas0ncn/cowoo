import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import type { ConnectorBotIdentity, ConnectorProviderAdapter } from '@cowoo/connector'
import type { DaemonWsEvent } from '@cowoo/shared'
import { Hono } from 'hono'
import { expect, it, vi } from 'vitest'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { registerConnectorRoutes } from '../server/daemon-connector-routes.js'
import { ConnectorManager } from './connector-manager.js'
import type { ConnectorSecretStore } from './connector-secret-store.js'

it('refreshes enabled bot identities during startup and connector GET, with a shared cooldown', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-bot-identity-refresh-'))
  const paths = resolveCowooPaths(dir)
  const database = new CowooDatabase(paths.dbFile)
  const events: DaemonWsEvent[] = []
  const identity = Promise.withResolvers<ConnectorBotIdentity>()
  const fetchBotIdentity = vi.fn<ConnectorProviderAdapter['fetchBotIdentity']>()
  fetchBotIdentity.mockReturnValueOnce(identity.promise)
  const verifyAndEnforceBot = vi.fn()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000)
  const manager = new ConnectorManager({
    db: database.db,
    paths,
    repository: new ProjectRepository(database.db, paths),
    secretStore: { decrypt: async () => 'test-credential' } as ConnectorSecretStore,
    providers: [
      {
        provider: 'feishu',
        fetchBotIdentity,
        verifyAndEnforceBot,
        connectBotStream: async () => ({ close: vi.fn() })
      } as unknown as ConnectorProviderAdapter
    ],
    turnRunner: {} as ThreadTurnRunner,
    broadcast: (event) => events.push(event)
  })

  try {
    const bot = manager.connectorRepo.upsertBot({
      provider: 'feishu',
      scope: 'global',
      agentId: null,
      defaultProjectId: null,
      externalAppId: 'cli_chief',
      botName: 'Stored name',
      botOpenId: null,
      domain: 'feishu',
      secretCiphertext: 'test-encrypted-value',
      secretHint: '••••',
      status: 'connected',
      enabled: true,
      lastError: null,
      missingRequiredScopes: [],
      missingOptionalScopes: []
    })
    const app = new Hono()
    registerConnectorRoutes(app, manager)
    const overview = () => manager.listProviders()[0]?.defaultBot
    const read = async () => {
      const response = await app.request('/api/connectors')
      expect(response.status).toBe(200)
      return response.json()
    }

    manager.start()
    await setImmediate()
    expect(fetchBotIdentity).toHaveBeenCalledTimes(1)
    expect(await read()).toMatchObject({ providers: [{ defaultBot: { botName: 'Stored name' } }] })
    expect(fetchBotIdentity).toHaveBeenCalledTimes(1)

    identity.resolve({ botName: 'Current Feishu name', botOpenId: 'ou_chief' })
    await setImmediate()
    expect(manager.connectorRepo.getBotById(bot.id)).toMatchObject({
      botName: 'Current Feishu name',
      botOpenId: 'ou_chief'
    })
    expect(events).toContainEqual({
      kind: 'connector_updated',
      overview: manager.listProviders()[0]
    })
    expect(verifyAndEnforceBot).not.toHaveBeenCalled()

    clock.mockReturnValue(159_999)
    await read()
    expect(fetchBotIdentity).toHaveBeenCalledTimes(1)

    clock.mockReturnValue(160_000)
    fetchBotIdentity.mockRejectedValueOnce(new Error('Temporary provider error'))
    const eventCount = events.length
    expect(await read()).toMatchObject({
      providers: [{ defaultBot: { botName: 'Current Feishu name' } }]
    })
    await setImmediate()
    expect(fetchBotIdentity).toHaveBeenCalledTimes(2)
    await read()
    expect(fetchBotIdentity).toHaveBeenCalledTimes(2)
    expect(overview()).toMatchObject({ botOpenId: 'ou_chief', lastError: null })
    expect(events).toHaveLength(eventCount)

    clock.mockReturnValue(220_000)
    fetchBotIdentity.mockResolvedValueOnce({ botName: 'Renamed again', botOpenId: null })
    await read()
    await setImmediate()
    expect(overview()).toMatchObject({ botName: 'Renamed again', botOpenId: 'ou_chief' })

    clock.mockReturnValue(280_000)
    manager.connectorRepo.updateBotState(bot.id, { enabled: false })
    await read()
    expect(fetchBotIdentity).toHaveBeenCalledTimes(3)
  } finally {
    manager.dispose()
    database.close()
    clock.mockRestore()
    rmSync(dir, { recursive: true, force: true })
  }
})
