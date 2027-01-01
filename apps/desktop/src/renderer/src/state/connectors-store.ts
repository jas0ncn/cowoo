import type {
  ConnectorAuthSession,
  ConnectorPairingSession,
  ConnectorProviderId,
  ConnectorProviderOverview,
  DaemonRuntimeInfo,
  DaemonWsEvent,
  WeixinConnectorOverview,
  WeixinQrSession
} from '@cowoo/shared'
import { create } from 'zustand'
import { fetchConnectors } from '@/lib/daemon-client'
import { fetchWeixinConnector } from '@/lib/weixin-connector-api'
import { applyTelegramDaemonEvent } from './telegram-connectors-store'

export interface ConnectorsState {
  providers: Partial<Record<ConnectorProviderId, ConnectorProviderOverview>>
  authSessions: Record<string, ConnectorAuthSession>
  pairingByProvider: Partial<Record<ConnectorProviderId, ConnectorPairingSession | null>>
  weixin: WeixinConnectorOverview | null
  weixinQrSession: WeixinQrSession | null
  weixinQrRevision: number
  loaded: boolean
  loading: boolean
  error: string | null

  hydrate(daemon: DaemonRuntimeInfo): Promise<void>
  applyOverview(overview: ConnectorProviderOverview): void
  applyAuthSession(session: ConnectorAuthSession): void
  removeAuthSession(sessionId: string): void
  applyPairing(provider: ConnectorProviderId, pairing: ConnectorPairingSession | null): void
  applyWeixinOverview(overview: WeixinConnectorOverview): void
  applyWeixinQrSession(session: WeixinQrSession | null): void
}

export const useConnectorsStore = create<ConnectorsState>((set, get) => ({
  providers: {},
  authSessions: {},
  pairingByProvider: {},
  weixin: null,
  weixinQrSession: null,
  weixinQrRevision: 0,
  loaded: false,
  loading: false,
  error: null,

  async hydrate(daemon) {
    const initialProviders = get().providers
    const initialWeixin = get().weixin
    const initialWeixinQrRevision = get().weixinQrRevision
    set({ loading: true, error: null })
    try {
      const [{ providers }, weixinDetail] = await Promise.all([
        fetchConnectors(daemon),
        fetchWeixinConnector(daemon).catch(() => null)
      ])
      const map: Partial<Record<ConnectorProviderId, ConnectorProviderOverview>> = {}
      for (const item of providers) {
        map[item.provider] = item
      }
      const nextWeixin = weixinDetail?.overview ?? null
      set((state) => {
        // A background refresh can broadcast before this HTTP snapshot arrives.
        for (const overview of Object.values(state.providers)) {
          const provider = overview.provider
          if (overview !== initialProviders[provider]) map[provider] = overview
        }
        const resolvedWeixin =
          state.weixin !== initialWeixin && state.weixin ? state.weixin : nextWeixin
        const resolvedQrSession =
          state.weixinQrRevision !== initialWeixinQrRevision
            ? state.weixinQrSession
            : weixinDetail
              ? weixinDetail.qrSession
              : state.weixinQrSession
        return {
          providers: map,
          weixin: resolvedWeixin,
          weixinQrSession: resolvedQrSession,
          loaded: true,
          loading: false,
          error: null
        }
      })
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  },

  applyOverview(overview) {
    set((state) => ({
      providers: { ...state.providers, [overview.provider]: overview },
      loaded: true
    }))
  },

  applyAuthSession(session) {
    set((state) => {
      if (session.status === 'cancelled') {
        const next = { ...state.authSessions }
        delete next[session.sessionId]
        return { authSessions: next }
      }
      return {
        authSessions: { ...state.authSessions, [session.sessionId]: session }
      }
    })
  },

  removeAuthSession(sessionId) {
    set((state) => {
      if (!(sessionId in state.authSessions)) return state
      const next = { ...state.authSessions }
      delete next[sessionId]
      return { authSessions: next }
    })
  },

  applyPairing(provider, pairing) {
    set((state) => ({
      pairingByProvider: { ...state.pairingByProvider, [provider]: pairing }
    }))
  },

  applyWeixinOverview(overview) {
    set({ weixin: overview, loaded: true })
  },

  applyWeixinQrSession(session) {
    if (
      !session ||
      session.status === 'cancelled' ||
      session.status === 'confirmed' ||
      session.status === 'binded_redirect'
    ) {
      set((state) => ({ weixinQrSession: null, weixinQrRevision: state.weixinQrRevision + 1 }))
      return
    }
    set((state) => ({ weixinQrSession: session, weixinQrRevision: state.weixinQrRevision + 1 }))
  }
}))

export function applyConnectorDaemonEvent(event: DaemonWsEvent): boolean {
  const store = useConnectorsStore.getState()
  if (event.kind === 'connector_updated') {
    store.applyOverview(event.overview)
    return true
  }
  if (event.kind === 'connector_auth_session_updated') {
    store.applyAuthSession(event.session)
    return true
  }
  if (event.kind === 'connector_pairing_updated') {
    store.applyPairing(event.provider, event.pairing)
    return true
  }
  if (event.kind === 'weixin_connector_updated') {
    store.applyWeixinOverview(event.overview)
    return true
  }
  if (event.kind === 'weixin_qr_session_updated') {
    store.applyWeixinQrSession(event.session)
    return true
  }
  return applyTelegramDaemonEvent(event)
}

export function selectHasConnectedConnector(state: ConnectorsState): boolean {
  if (state.weixin?.status === 'connected') return true
  const feishu = state.providers.feishu
  if (!feishu) return false
  if (feishu.defaultBot?.status === 'connected') return true
  return feishu.agentBots.some((bot) => bot.status === 'connected')
}
