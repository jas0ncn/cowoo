import type { DaemonRuntimeInfo, WeixinQrSession } from '@cowoo/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useConnectorsStore } from './connectors-store'

const mockFetchConnectors = vi.fn()
const mockFetchWeixinConnector = vi.fn()

vi.mock('@/lib/daemon-client', () => ({
  fetchConnectors: (...args: unknown[]) => mockFetchConnectors(...args),
  fetchWeixinConnector: (...args: unknown[]) => mockFetchWeixinConnector(...args)
}))

const daemon: DaemonRuntimeInfo = {
  host: '127.0.0.1',
  port: 4321,
  token: 'test-token-123456',
  pid: 1,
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
    mockFetchConnectors.mockReset()
    mockFetchWeixinConnector.mockReset()
    useConnectorsStore.setState({
      providers: {},
      authSessions: {},
      pairingByProvider: {},
      weixin: null,
      weixinQrSession: null,
      loaded: false,
      loading: false,
      error: null
    })
  })

  it('preserves a newer WS weixinQrSession arriving while hydrate() is in flight', async () => {
    const weixinDeferred = Promise.withResolvers<{ overview: null; qrSession: WeixinQrSession }>()
    mockFetchConnectors.mockResolvedValue({ providers: [] })
    mockFetchWeixinConnector.mockReturnValue(weixinDeferred.promise)

    const hydrating = useConnectorsStore.getState().hydrate(daemon)
    const newer = qrSession('qr-new', 'wait')
    useConnectorsStore.getState().applyWeixinQrSession(newer)

    weixinDeferred.resolve({ overview: null, qrSession: qrSession('qr-old', 'initializing') })
    await hydrating

    expect(useConnectorsStore.getState().weixinQrSession).toEqual(newer)
  })
})
