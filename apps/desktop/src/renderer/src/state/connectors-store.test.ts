import {
  ConnectorProviderOverviewSchema,
  type DaemonRuntimeInfo,
  type WeixinQrSession
} from '@cowoo/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchConnectors } from '@/lib/daemon-client'
import { fetchWeixinConnector } from '@/lib/weixin-connector-api'
import { useConnectorsStore } from './connectors-store'

vi.mock('@/lib/daemon-client', () => ({ fetchConnectors: vi.fn() }))
vi.mock('@/lib/weixin-connector-api', () => ({ fetchWeixinConnector: vi.fn() }))

const daemon: DaemonRuntimeInfo = {
  pid: 1,
  host: '127.0.0.1',
  port: 41234,
  token: 'test-token-123456',
  startedAt: 1,
  appVersion: '0.17.2'
}

const qrSession = (id: string, status: WeixinQrSession['status']): WeixinQrSession => ({
  sessionId: id,
  status,
  qrContent: null,
  verifyCodeError: null,
  refreshCount: 0,
  maxRefreshes: 3,
  expiresAt: null,
  errorMessage: null
})

describe('useConnectorsStore.hydrate', () => {
  beforeEach(() => {
    vi.mocked(fetchConnectors).mockReset()
    vi.mocked(fetchWeixinConnector).mockReset()
    useConnectorsStore.setState({
      providers: {},
      authSessions: {},
      pairingByProvider: {},
      weixin: null,
      weixinQrSession: null,
      weixinQrRevision: 0,
      loaded: false,
      loading: false,
      error: null
    })
  })

  it('retains a new bot identity pushed before the connector HTTP snapshot arrives', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof fetchConnectors>>>()
    vi.mocked(fetchConnectors).mockReturnValueOnce(pending.promise)
    vi.mocked(fetchWeixinConnector).mockResolvedValueOnce(null as never)
    const initial = ConnectorProviderOverviewSchema.parse({
      provider: 'feishu',
      enabled: true,
      settings: {},
      defaultBot: {
        id: 'woo-bot',
        provider: 'feishu',
        scope: 'global',
        agentId: null,
        defaultProjectId: null,
        externalAppId: 'cli_woo',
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
    const hydrating = state.hydrate(daemon)

    state.applyOverview({
      ...initial,
      defaultBot: { ...initial.defaultBot!, botName: 'Renamed Feishu bot', botOpenId: 'ou_woo' }
    })
    pending.resolve({ providers: [initial] })
    await hydrating

    expect(useConnectorsStore.getState().providers.feishu?.defaultBot).toMatchObject({
      botName: 'Renamed Feishu bot',
      botOpenId: 'ou_woo'
    })
  })

  it('preserves a newer WS weixinQrSession arriving while hydrate() is in flight', async () => {
    const weixinDeferred = Promise.withResolvers<{ overview: null; qrSession: WeixinQrSession }>()
    vi.mocked(fetchConnectors).mockResolvedValueOnce({ providers: [] })
    vi.mocked(fetchWeixinConnector).mockReturnValueOnce(weixinDeferred.promise as never)

    const hydrating = useConnectorsStore.getState().hydrate(daemon)
    const newer = qrSession('qr-new', 'wait')
    useConnectorsStore.getState().applyWeixinQrSession(newer)

    weixinDeferred.resolve({ overview: null, qrSession: qrSession('qr-old', 'initializing') })
    await hydrating

    expect(fetchWeixinConnector).toHaveBeenCalledOnce()
    expect(useConnectorsStore.getState().weixinQrSession).toEqual(newer)
  })

  it('does not resurrect a cancelled QR session on null -> session -> null ABA race', async () => {
    const weixinDeferred = Promise.withResolvers<{ overview: null; qrSession: WeixinQrSession }>()
    vi.mocked(fetchConnectors).mockResolvedValueOnce({ providers: [] })
    vi.mocked(fetchWeixinConnector).mockReturnValueOnce(weixinDeferred.promise as never)

    const hydrating = useConnectorsStore.getState().hydrate(daemon)
    useConnectorsStore.getState().applyWeixinQrSession(qrSession('qr-1', 'wait'))
    useConnectorsStore.getState().applyWeixinQrSession(qrSession('qr-1', 'cancelled'))

    weixinDeferred.resolve({ overview: null, qrSession: qrSession('qr-1', 'wait') })
    await hydrating

    expect(fetchWeixinConnector).toHaveBeenCalledOnce()
    expect(useConnectorsStore.getState().weixinQrSession).toBeNull()
  })
})
