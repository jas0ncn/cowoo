import type { AllEngineCliSettings, EngineKind, EngineVersionUpdate } from '@cowoo/shared'
import { readManagedEngineReleaseVersion } from './engine-install-sources.js'

function numberOrder(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length
  return a === b ? 0 : a > b ? 1 : -1
}

function semanticVersion(input: string) {
  const match =
    /^(?:[a-z][\w -]* )?v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-z.-]+))?(?:\+[\da-z.-]+)?(?: \([\w .-]+\))?$/i.exec(
      input.trim()
    )
  if (!match) return
  const prerelease = match[4]?.split('.') ?? []
  if (prerelease.some((part) => !part || /^0\d+$/.test(part))) return
  return { core: [match[1]!, match[2]!, match[3]!], prerelease }
}

function prereleaseOrder(a: string[], b: string[]): number {
  if (!a.length || !b.length) return Number(!a.length) - Number(!b.length)
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const left = a[i]!
    const right = b[i]!
    if (left === right) continue
    const leftNumeric = /^\d+$/.test(left)
    const rightNumeric = /^\d+$/.test(right)
    if (leftNumeric && rightNumeric) return numberOrder(left, right)
    if (leftNumeric !== rightNumeric) return Number(rightNumeric) - Number(leftNumeric)
    return left > right ? 1 : -1
  }
  return a.length - b.length
}

export function isNewerEngineRelease(
  engine: EngineKind,
  installed: string,
  available: string
): boolean {
  if (engine === 'cursor') {
    const build =
      /^(?:cursor(?:-agent)? )?(\d{4}\.\d{2}\.\d{2})(?:-(\d{2}-\d{2}-\d{2}))?-[a-f0-9]+$/i
    const before = build.exec(installed.trim())
    const after = build.exec(available.trim())
    if (!before?.[1] || !after?.[1]) return false
    return (
      after[1] > before[1] ||
      Boolean(after[1] === before[1] && before[2] && after[2] && after[2] > before[2])
    )
  }
  const before = semanticVersion(installed)
  const after = semanticVersion(available)
  if (!before || !after) return false
  for (let i = 0; i < 3; i++) {
    const order = numberOrder(after.core[i]!, before.core[i]!)
    if (order) return order > 0
  }
  return prereleaseOrder(after.prerelease, before.prerelease) > 0
}

export async function checkManagedEngineUpdates(
  settings: AllEngineCliSettings
): Promise<EngineVersionUpdate[]> {
  const candidates = Object.keys(settings) as EngineKind[]
  const results = await Promise.all(
    candidates.map(async (engine) => {
      const installedVersion = settings[engine]?.managedInstallation?.version
      if (!installedVersion) return
      try {
        const latestVersion = await readManagedEngineReleaseVersion(engine)
        if (latestVersion && isNewerEngineRelease(engine, installedVersion, latestVersion)) {
          return { engine, installedVersion, latestVersion }
        }
      } catch {
        // An unreachable or invalid feed provides no evidence for an update notice.
      }
    })
  )
  return results.filter((update) => update !== undefined)
}
