import { createHmac, randomBytes } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { checkEngineUpdates, probeInstalledEngine } from '@cowoo/agent-engine'
import type {
  EngineCliSettings,
  EngineKind,
  EngineOperationError,
  EngineProbeStatus,
  EngineSelectedVersionUpdate
} from '@cowoo/shared'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import type { EngineInstaller } from './engine-installer.js'
import { readManagedEngineReleaseVersion } from './engine-install-sources.js'
import {
  inspectExternalEngineUpdate,
  readClaudeNativeRelease,
  updateExternalEngine
} from './external-engine-updates.js'
import { isNewerEngineRelease } from './managed-engine-updates.js'

type UpdateSource =
  | Awaited<ReturnType<typeof inspectExternalEngineUpdate>>
  | { kind: 'managed'; identity: string }

function manualUpdateUrl(engine: EngineKind): string | undefined {
  switch (engine) {
    case 'claude':
      return 'https://code.claude.com/docs/en/setup#update-manually'
    case 'codex':
      return 'https://developers.openai.com/codex/cli'
    case 'antigravity':
      return 'https://antigravity.google/docs/cli/getting-started/'
    case 'cursor':
      return 'https://cursor.com/docs/cli/installation'
    case 'opencode':
      return 'https://opencode.ai/v2/docs'
    case 'trae':
      return 'https://www.trae.cn'
  }
}

function sameSelection(first: EngineCliSettings, second: EngineCliSettings) {
  return (
    first.executableOverride === second.executableOverride &&
    first.preferredSource === second.preferredSource &&
    first.extraArgs === second.extraArgs &&
    isDeepStrictEqual(first.managedInstallation, second.managedInstallation) &&
    isDeepStrictEqual(first.env, second.env)
  )
}

export class EngineUpdateTargets {
  private readonly signingKey = randomBytes(32)

  constructor(
    private readonly settings: EngineSettingsStore,
    private readonly installer?: EngineInstaller
  ) {}

  async candidate(
    probe: EngineProbeStatus,
    settings: EngineCliSettings,
    releases: { external?: string; managed?: string }
  ): Promise<EngineSelectedVersionUpdate | undefined> {
    const source = await this.inspect(probe, settings)
    const latest =
      source.kind === 'claude-native'
        ? await readClaudeNativeRelease(source.channel).catch(() => undefined)
        : source.kind === 'managed'
          ? releases.managed
          : (releases.external ?? (source.kind === 'manual' ? releases.managed : undefined))
    return this.describe(probe, settings, source, latest)
  }

  async update(
    engine: EngineKind,
    target: string,
    signal: AbortSignal
  ): Promise<EngineOperationError | undefined> {
    const settings = this.settings.get(engine)
    const probe = await this.probe(engine, settings, signal)
    const source = await this.inspect(probe, settings)
    if (source.kind === 'manual') return 'stale-update-target'

    const latest = await this.latestRelease(probe, source).catch(() => undefined)
    const confirmed = await this.probe(engine, settings, signal)
    const confirmedSource = await this.inspect(confirmed, settings)
    const candidate = this.describe(confirmed, settings, confirmedSource, latest)
    if (signal.aborted) return 'operation-failed'
    if (
      candidate?.action !== 'update' ||
      candidate.updateTarget !== target ||
      !isDeepStrictEqual(source, confirmedSource) ||
      !sameSelection(settings, this.settings.get(engine))
    )
      return 'stale-update-target'

    if (source.kind === 'managed') {
      if (!this.installer) return 'stale-update-target'
      const installed = await this.installer.install(engine).catch(() => null)
      if (!installed || signal.aborted) return 'download-failed'
      const updated = await this.probe(
        engine,
        { ...settings, managedInstallation: installed },
        signal
      )
      if (signal.aborted) return 'operation-failed'
      if (!sameSelection(settings, this.settings.get(engine))) return 'stale-update-target'
      if (!this.verifiedUpgrade(candidate, updated)) return 'version-unchanged'
      await this.settings.setManagedInstallation(
        engine,
        {
          ...installed,
          ...(settings.managedInstallation?.legacyExecutablePath && {
            legacyExecutablePath: settings.managedInstallation.legacyExecutablePath
          })
        },
        false
      )
      return
    }

    const completed = await updateExternalEngine(
      source,
      candidate.executablePath,
      candidate.latestVersion,
      settings,
      signal
    )
    if (!completed || signal.aborted) return 'operation-failed'
    const updated = await this.probe(engine, settings, signal)
    const updatedSource = await this.inspect(updated, settings)
    if (!sameSelection(settings, this.settings.get(engine))) return 'stale-update-target'
    if (
      updated.executablePath !== candidate.executablePath ||
      updatedSource.kind !== source.kind ||
      !this.verifiedUpgrade(candidate, updated)
    )
      return 'version-unchanged'
  }

  private probe(engine: EngineKind, settings: EngineCliSettings, signal: AbortSignal) {
    return probeInstalledEngine(engine, settings, this.installer?.resolveInstalledNode, signal)
  }

  private async inspect(
    probe: EngineProbeStatus,
    settings: EngineCliSettings
  ): Promise<UpdateSource> {
    const { executablePath, engine } = probe
    if (executablePath && this.installer) {
      const belongsToCowoo = await this.installer.ownsExecutable(engine, executablePath)
      if (belongsToCowoo && settings.executableOverride)
        return { kind: 'manual', reason: 'fixed-version' }
      const selectedManaged = settings.preferredSource === 'managed' && !settings.executableOverride
      if (selectedManaged || belongsToCowoo) {
        if (
          !selectedManaged ||
          !belongsToCowoo ||
          !this.installer.supports(engine) ||
          settings.managedInstallation?.executablePath !== executablePath ||
          settings.managedInstallation.version !== probe.version
        )
          return { kind: 'manual', reason: 'source-conflict' }
        try {
          const entry = await stat(executablePath, { bigint: true })
          return {
            kind: 'managed',
            identity: `${entry.dev}:${entry.ino}:${entry.mtimeNs}:${entry.size}`
          }
        } catch {
          return { kind: 'manual', reason: 'source-conflict' }
        }
      }
    }
    return inspectExternalEngineUpdate(probe, settings)
  }

  private async latestRelease(
    probe: EngineProbeStatus,
    source: Exclude<UpdateSource, { kind: 'manual' }>
  ) {
    if (source.kind === 'managed') return readManagedEngineReleaseVersion(probe.engine)
    if (source.kind === 'claude-native') return readClaudeNativeRelease(source.channel)
    return (await checkEngineUpdates([probe]))[0]?.latestVersion
  }

  private describe(
    probe: EngineProbeStatus,
    settings: EngineCliSettings,
    source: UpdateSource,
    latestVersion?: string
  ): EngineSelectedVersionUpdate | undefined {
    const { engine, executablePath, version } = probe
    if (
      !executablePath ||
      !version ||
      !latestVersion ||
      !isNewerEngineRelease(engine, version, latestVersion)
    )
      return
    const candidate = { engine, executablePath, installedVersion: version, latestVersion }
    if (source.kind === 'manual') {
      return {
        ...candidate,
        action: 'manual',
        reason: source.reason,
        manualUrl: manualUpdateUrl(engine)
      }
    }
    if (
      source.kind === 'claude-native' &&
      source.minimumVersions.some((minimum) => isNewerEngineRelease(engine, latestVersion, minimum))
    ) {
      return {
        ...candidate,
        action: 'manual',
        reason: 'fixed-version',
        manualUrl: manualUpdateUrl(engine)
      }
    }
    const updateTarget = createHmac('sha256', this.signingKey)
      .update(
        JSON.stringify([
          candidate,
          source,
          settings.executableOverride,
          settings.preferredSource,
          settings.managedInstallation,
          settings.extraArgs,
          Object.entries(settings.env).toSorted(([left], [right]) => left.localeCompare(right))
        ])
      )
      .digest('hex')
    return { ...candidate, action: 'update', updateTarget }
  }

  private verifiedUpgrade(candidate: EngineSelectedVersionUpdate, observed: EngineProbeStatus) {
    return (
      observed.version &&
      isNewerEngineRelease(candidate.engine, candidate.installedVersion, observed.version) &&
      !isNewerEngineRelease(candidate.engine, observed.version, candidate.latestVersion)
    )
  }
}
