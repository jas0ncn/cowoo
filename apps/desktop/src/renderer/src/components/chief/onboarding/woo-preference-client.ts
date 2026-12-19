import {
  type ChiefSettings,
  WooPreferenceSnapshotSchema,
  type DaemonRuntimeInfo,
  type WooPreferenceSnapshot
} from '@cowoo/shared'
import { daemonFetch } from '@/lib/daemon-client'
import { wooSettingsResource } from './woo-settings-resource'
const path = '/api/chief/preferences'
export async function loadPreferences(daemon: DaemonRuntimeInfo, signal: AbortSignal) {
  return WooPreferenceSnapshotSchema.parse(await daemonFetch(daemon, path, { signal }))
}
export async function savePreferences(
  daemon: DaemonRuntimeInfo,
  { preferences, revision }: WooPreferenceSnapshot
) {
  return WooPreferenceSnapshotSchema.parse(
    await daemonFetch(daemon, path, {
      method: 'PUT',
      body: JSON.stringify({ preferences, revision })
    })
  )
}

export const runtimePath = '/api/settings/chief'
export const preferencesResource = wooSettingsResource(loadPreferences, (daemon, value, base) =>
  savePreferences(daemon, { ...value, revision: base.revision })
)
export const runtimeResource = wooSettingsResource<ChiefSettings>(
  async (daemon, signal) =>
    (await daemonFetch<{ settings: ChiefSettings }>(daemon, runtimePath, { signal })).settings,
  async (daemon, value) =>
    (
      await daemonFetch<{ settings: ChiefSettings }>(daemon, runtimePath, {
        method: 'PUT',
        body: JSON.stringify(value)
      })
    ).settings
)
export function loadSetup(daemon: DaemonRuntimeInfo, signal: AbortSignal) {
  return Promise.all([
    preferencesResource.load(daemon, signal),
    runtimeResource.load(daemon, signal).then((settings) => ({ settings }))
  ])
}
