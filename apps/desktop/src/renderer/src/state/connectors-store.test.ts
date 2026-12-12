import { ConnectorProviderOverviewSchema } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { fetchConnectors } from '@/lib/daemon-client'
import { useConnectorsStore } from './connectors-store'

vi.mock('@/lib/daemon-client', () => ({ fetchConnectors: vi.fn() }))

it('retains a new bot identity pushed before the connector HTTP snapshot arrives', async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof fetchConnectors>>>()
  vi.mocked(fetchConnectors).mockReturnValueOnce(pending.promise)
  const initial = ConnectorProviderOverviewSchema.parse({
    provider: 'feishu',
    enabled: true,
    settings: {},
    defaultBot: {
      id: 'chief-bot',
      provider: 'feishu',
      scope: 'global',
      agentId: null,
      defaultProjectId: null,
      externalAppId: 'cli_chief',
      botName: 'Previous Feishu name',
      domain: 'feishu',
      hasSecret: true,
      secretHint: '••••',
      status: 'connected',
      enabled: true,
      lastError: null,
      missingRequiredScopes: [],
      missingOptionalScopes: [],
      batchImportJson: null,
      openPlatformUrl: null,
      createdAt: 1,
      updatedAt: 1
    },
    agentBots: [],
    allowlist: [],
    bindings: []
  })
  const state = useConnectorsStore.getState()
  state.applyOverview(initial)
  const hydrating = state.hydrate({
    pid: 1,
    host: '127.0.0.1',
    port: 41234,
    token: 'test-token',
    startedAt: 1,
    appVersion: '0.0.0'
  })

  state.applyOverview({
    ...initial,
    defaultBot: { ...initial.defaultBot!, botName: 'Renamed Feishu bot', botOpenId: 'ou_chief' }
  })
  pending.resolve({ providers: [initial] })
  await hydrating

  expect(useConnectorsStore.getState().providers.feishu?.defaultBot).toMatchObject({
    botName: 'Renamed Feishu bot',
    botOpenId: 'ou_chief'
  })
})
