import { isDeepStrictEqual } from 'node:util'
import type { AllEngineCliSettings, EngineProbeStatus } from '@cowoo/shared'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import type { EngineInstaller } from './engine-installer.js'

export async function adoptLegacyEngineInstallations(
  probes: readonly EngineProbeStatus[],
  snapshot: AllEngineCliSettings,
  store: EngineSettingsStore,
  installer: EngineInstaller,
  isCurrent: () => boolean
): Promise<void> {
  const matches = await Promise.all(
    probes.map(async ({ engine, executablePath, version }) => {
      const settings = snapshot[engine]
      if (
        !version ||
        !executablePath ||
        settings?.managedInstallation ||
        settings?.executableOverride !== executablePath
      )
        return
      if (await installer.legacyInstallationDirectory(engine, executablePath)) {
        return { engine, executablePath, version }
      }
    })
  )
  if (!isCurrent()) return

  for (const match of matches) {
    if (!match) continue
    const { engine, executablePath, version } = match
    if (!isDeepStrictEqual(snapshot[engine]?.env, store.get(engine).env)) continue
    await store.adoptLegacyInstallation(engine, executablePath, version)
    snapshot[engine] = store.get(engine)
  }
}
