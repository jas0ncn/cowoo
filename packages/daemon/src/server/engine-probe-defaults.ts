import type { AgentPermissionMode, EngineKind } from '@cowoo/shared'
import { resolveEngineDefaults } from '@cowoo/agent-engine'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'

interface ProbeForDefaults {
  readonly engine: EngineKind
  readonly available: boolean
  readonly executablePath: string | null
}

export async function resolveProbeDefaults(
  probes: readonly ProbeForDefaults[],
  engineSettingsStore: EngineSettingsStore
): Promise<Map<EngineKind, { model: string | null; permissionMode: AgentPermissionMode }>> {
  return new Map(
    await Promise.all(
      probes.map(
        async (probe) =>
          [
            probe.engine,
            await resolveEngineDefaults(probe.engine, engineSettingsStore.get(probe.engine), {
              executablePath: probe.available ? probe.executablePath : null
            })
          ] as const
      )
    )
  )
}
