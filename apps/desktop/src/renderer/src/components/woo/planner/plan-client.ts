import { WOO_THREAD_ID, type DaemonWsEvent } from '@cowoo/shared'
import type { WooPlan, WooPlanSnapshot, WooPlanHistory, WooPlanVerb } from '@cowoo/shared'
import { create } from 'zustand'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

type View = WooPlanSnapshot & { failed: boolean }
export const usePlans = create<View>(() => ({
  items: [],
  closed: [],
  cards: [],
  unread: [],
  nextOffset: null,
  failed: false
}))
let request = 0
export async function refreshWooPlans(more = false) {
  const daemon = useWorkspaceStore.getState().daemon
  if (!daemon) return
  const seq = ++request
  const count = usePlans.getState().items.length + (more ? 50 : 0)
  try {
    const snapshot = await daemonFetch<WooPlanSnapshot>(daemon, '/api/woo/items')
    while (snapshot.nextOffset !== null && snapshot.items.length < count) {
      if (seq !== request) return
      const page = await daemonFetch<WooPlanSnapshot>(
        daemon,
        '/api/woo/items?offset=' + snapshot.nextOffset
      )
      snapshot.items.push(...page.items)
      snapshot.nextOffset = page.nextOffset
    }
    if (seq === request && daemon === useWorkspaceStore.getState().daemon)
      usePlans.setState({ ...snapshot, failed: false })
  } catch {
    if (seq === request) usePlans.setState({ failed: true })
  }
}
export function postPlan<T>(path: string, body: unknown) {
  const daemon = useWorkspaceStore.getState().daemon
  if (!daemon) throw new Error('Daemon unavailable.')
  return daemonFetch<T>(daemon, '/api/woo/items/' + path, {
    method: 'POST',
    body: JSON.stringify(body)
  })
}
export function planAction<T = WooPlan>(item: WooPlan, verb: WooPlanVerb, extra: object = {}) {
  const path = item.kind.replace('_', '-') + '/' + verb
  return postPlan<T>(path, {
    id: item.id,
    ...(verb === 'history' ? {} : { revision: item.revision }),
    ...extra
  })
}
export const historyFor = (item: WooPlan) => planAction<WooPlanHistory>(item, 'history')

export function refreshPlansForEvents(events: readonly DaemonWsEvent[]) {
  if (
    events.some(
      (e) =>
        e.kind === 'woo_plans_changed' ||
        e.kind === 'daemon_ready' ||
        (e.kind === 'message_updated' &&
          e.message.threadId === WOO_THREAD_ID &&
          e.message.status === 'done')
    )
  )
    void refreshWooPlans()
}
