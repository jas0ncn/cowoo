import {
  TelegramConnectorOverviewSchema,
  TelegramDeliverySchema,
  type DaemonRuntimeInfo,
  type DaemonWsEvent,
  type TelegramConnectorOverview,
  type TelegramDelivery
} from '@cowoo/shared'
import { create } from 'zustand'
import { telegramApi } from '@/lib/telegram-connector-api'

type PairingLink = Pick<
  Awaited<ReturnType<typeof telegramApi.startPairing>>,
  'pairingId' | 'startUrl'
>
type BindingLink = Pick<
  Awaited<ReturnType<typeof telegramApi.startBinding>>,
  'requestId' | 'startGroupUrl' | 'bindCommand'
>
type Mutation = Readonly<{ overview: TelegramConnectorOverview }> &
  Partial<PairingLink & BindingLink>

interface TelegramConnectorsState {
  overview: TelegramConnectorOverview | null
  live: boolean
  loadFailed: boolean
  pairingLink: PairingLink | null
  bindingLinks: Record<string, BindingLink>
  deliveriesByResponse: Record<string, TelegramDelivery>
}

const initialState: TelegramConnectorsState = {
  overview: null,
  live: false,
  loadFailed: false,
  pairingLink: null,
  bindingLinks: {},
  deliveriesByResponse: {}
}

export const useTelegramConnectorsStore = create<TelegramConnectorsState>(() => initialState)

let activeDaemon: DaemonRuntimeInfo | null = null
let refreshId = 0

export function setTelegramDaemon(daemon: DaemonRuntimeInfo | null): void {
  if (activeDaemon === daemon) return
  activeDaemon = daemon
  refreshId += 1
  useTelegramConnectorsStore.setState(initialState)
}

export function setTelegramDaemonLive(daemon: DaemonRuntimeInfo, live: boolean): void {
  if (activeDaemon === daemon) useTelegramConnectorsStore.setState({ live })
}

function applyOverview(next: TelegramConnectorOverview, mutation?: Mutation): void {
  useTelegramConnectorsStore.setState((state) => {
    const overview =
      state.overview && state.overview.revision >= next.revision ? state.overview : next
    const bindingLinks = Object.fromEntries(
      Object.entries(state.bindingLinks).filter(([id]) =>
        overview.bindingRequests.some(
          (entry) => entry.id === id && entry.status === 'waiting_for_group'
        )
      )
    )
    if (
      mutation?.requestId &&
      mutation.startGroupUrl &&
      mutation.bindCommand &&
      overview.bindingRequests.some(
        (entry) => entry.id === mutation.requestId && entry.status === 'waiting_for_group'
      )
    ) {
      const { requestId, startGroupUrl, bindCommand } = mutation
      bindingLinks[requestId] = { requestId, startGroupUrl, bindCommand }
    }
    let pairingLink: PairingLink | null = null
    if (overview.pairing?.status === 'waiting_for_start') {
      if (mutation?.pairingId === overview.pairing.id && mutation.startUrl) {
        pairingLink = { pairingId: mutation.pairingId, startUrl: mutation.startUrl }
      } else if (state.pairingLink?.pairingId === overview.pairing.id) {
        pairingLink = state.pairingLink
      }
    }
    return { overview, bindingLinks, pairingLink, loadFailed: false }
  })
}

export function applyTelegramMutation(daemon: DaemonRuntimeInfo, mutation: Mutation): void {
  if (activeDaemon === daemon) applyOverview(mutation.overview, mutation)
}

export async function refreshTelegramOverview(daemon: DaemonRuntimeInfo): Promise<void> {
  if (activeDaemon !== daemon) return
  const requestId = ++refreshId
  const previousOverview = useTelegramConnectorsStore.getState().overview
  try {
    const { overview } = await telegramApi.overview(daemon)
    if (activeDaemon === daemon) applyOverview(overview)
  } catch {
    if (
      activeDaemon === daemon &&
      refreshId === requestId &&
      previousOverview === useTelegramConnectorsStore.getState().overview
    ) {
      useTelegramConnectorsStore.setState({ loadFailed: true })
    }
  }
}

function applyDeliveries(deliveries: readonly TelegramDelivery[]): void {
  useTelegramConnectorsStore.setState((state) => {
    const next = { ...state.deliveriesByResponse }
    for (const delivery of deliveries) {
      const previous = next[delivery.responseMessageId]
      if (!previous || previous.updatedAt < delivery.updatedAt) {
        next[delivery.responseMessageId] = delivery
      }
    }
    return { deliveriesByResponse: next }
  })
}

export async function refreshTelegramDeliveries(
  daemon: DaemonRuntimeInfo,
  threadId: string
): Promise<void> {
  try {
    const { deliveries } = await telegramApi.deliveries(daemon, threadId)
    if (activeDaemon === daemon) applyDeliveries(deliveries)
  } catch {
    return
  }
}

export function applyTelegramDaemonEvent(event: DaemonWsEvent): boolean {
  if (event.kind === 'telegram_connector_updated') {
    const parsed = TelegramConnectorOverviewSchema.safeParse(event.overview)
    if (activeDaemon && parsed.success) applyOverview(parsed.data)
    return true
  }
  if (event.kind === 'telegram_delivery_updated') {
    const parsed = TelegramDeliverySchema.safeParse(event.delivery)
    if (activeDaemon && parsed.success) applyDeliveries([parsed.data])
    return true
  }
  return false
}
