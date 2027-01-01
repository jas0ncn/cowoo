import type { DaemonRuntimeInfo, DaemonWsEvent, WooSettings } from '@cowoo/shared'
import { create } from 'zustand'
import { daemonFetch } from '@/lib/daemon-client'

export const runtimePath = '/api/settings/woo'
interface WooSettingsState {
  settings: WooSettings | null
  loaded: boolean
  hydrate(daemon: DaemonRuntimeInfo): Promise<void>
  applySettings(settings: WooSettings): void
}
export const useWooSettingsStore = create<WooSettingsState>((set, get) => ({
  settings: null,
  loaded: false,
  async hydrate(daemon) {
    const initial = get()
    try {
      const { settings } = await daemonFetch<{ settings: WooSettings }>(daemon, runtimePath)
      if (initial === get()) get().applySettings(settings)
    } catch {
      if (initial === get()) set({ settings: null, loaded: false })
    }
  },
  applySettings(settings) {
    set({ settings, loaded: true })
  }
}))
export const subscribeWooSettings = (listener: () => void) =>
  useWooSettingsStore.subscribe(listener)
export function applyWooSettingsDaemonEvent(event: DaemonWsEvent) {
  if (event.kind !== 'woo_settings_updated') return false
  useWooSettingsStore.getState().applySettings(event.settings)
  return true
}
