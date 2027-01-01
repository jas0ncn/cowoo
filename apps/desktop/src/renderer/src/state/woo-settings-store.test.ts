import { expect, it, vi } from 'vitest'
import type { DaemonRuntimeInfo, WooSettings } from '@cowoo/shared'
import { daemonFetch } from '@/lib/daemon-client'
import {
  applyWooSettingsDaemonEvent,
  useWooSettingsStore,
  subscribeWooSettings
} from './woo-settings-store'

vi.mock('@/lib/daemon-client', () => ({ daemonFetch: vi.fn() }))
it('keeps the latest owner when an HTTP snapshot arrives after a socket event', async () => {
  const snapshot: WooSettings = {
    engine: null,
    model: null,
    permissionMode: 'ask',
    reasoning: null,
    projectDirectory: '/projects',
    dailyReviewTime: '09:00',
    dailyReviewEnabled: true
  }
  vi.mocked(daemonFetch).mockResolvedValueOnce({ settings: snapshot })
  const notify = vi.fn()
  const unsubscribe = subscribeWooSettings(notify)
  const load = useWooSettingsStore.getState().hydrate({} as DaemonRuntimeInfo)
  const settings: WooSettings = {
    ...snapshot,
    feishuOwner: { id: 'account', idType: 'union_id', botId: 'bot', appId: 'app' }
  }
  expect(applyWooSettingsDaemonEvent({ kind: 'woo_settings_updated', settings })).toBe(true)
  await load
  expect(useWooSettingsStore.getState()).toMatchObject({ settings, loaded: true })
  expect(notify).toHaveBeenCalledTimes(1)
  unsubscribe()
})
