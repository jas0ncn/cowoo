import type {
  ConnectorAuthSession,
  ConnectorPairingSession,
  ConnectorProviderId,
  ConnectorProviderOverview,
  DaemonRuntimeInfo
} from '@cowoo/shared'
import { create } from 'zustand'
import { fetchConnectors } from '@/lib/daemon-client'

export interface ConnectorsState {
  providers: Partial<Record<ConnectorProviderId, ConnectorProviderOverview>>
  authSessions: Record<string, ConnectorAuthSession>
  pairingByProvider: Partial<Record<ConnectorProviderId, ConnectorPairingSession | null>>
  loaded: boolean
  loading: boolean
  error: string | null

  hydrate(daemon: DaemonRuntimeInfo): Promise<void>
  applyOverview(overview: ConnectorProviderOverview): void
  applyAuthSession(session: ConnectorAuthSession): void
  removeAuthSession(sessionId: string): void
  applyPairing(provider: ConnectorProviderId, pairing: ConnectorPairingSession | null): void
}

export const useConnectorsStore = create<ConnectorsState>((set, get) => ({
  providers: {},
  authSessions: {},
  pairingByProvider: {},
  loaded: false,
  loading: false,
  error: null,

  async hydrate(daemon) {
    const initialProviders = get().providers
    set({ loading: true, error: null })
    try {
      const { providers } = await fetchConnectors(daemon)
      const map: Partial<Record<ConnectorProviderId, ConnectorProviderOverview>> = {}
      for (const item of providers) {
        map[item.provider] = item
      }
      set((state) => {
        // A background identity refresh can broadcast before this HTTP snapshot arrives.
        for (const overview of Object.values(state.providers)) {
          const provider = overview.provider
          if (overview !== initialProviders[provider]) map[provider] = overview
        }
        return { providers: map, loaded: true, loading: false, error: null }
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
  }
}))

export function selectHasConnectedConnector(state: ConnectorsState): boolean {
  const feishu = state.providers.feishu
  if (!feishu) return false
  if (feishu.defaultBot?.status === 'connected') return true
  return feishu.agentBots.some((bot) => bot.status === 'connected')
}
