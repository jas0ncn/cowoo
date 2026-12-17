import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import {
  ScreenSnapSettingsSchema,
  type ScreenSnapSettings,
  type ScreenSnapSessionState
} from '@cowoo/shared'

export function readScreenSnapSettings(file: string): ScreenSnapSettings {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const settings = ScreenSnapSettingsSchema.parse(raw)
    if (
      !('everUsed' in raw) &&
      !('introSeen' in raw) &&
      (settings.lastTarget || settings.dismissedAccessibilityBanner)
    ) {
      return { ...settings, everUsed: true, introSeen: true }
    }
    return settings
  } catch {
    return ScreenSnapSettingsSchema.parse({})
  }
}

export function writeScreenSnapSettings(file: string, settings: ScreenSnapSettings) {
  const staging = file + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(staging, JSON.stringify(settings), { mode: 0o600, flag: 'wx' })
    renameSync(staging, file)
  } finally {
    rmSync(staging, { force: true })
  }
}

// Recording use must never retry shortcut registration or block a selection.
export function recordScreenSnapUse(
  file: string,
  settings: ScreenSnapSettings,
  mode: ScreenSnapSessionState['mode']
) {
  if (mode === 'idle' || (settings.everUsed && settings.introSeen)) return settings
  const next = { ...settings, everUsed: true, introSeen: true }
  try {
    writeScreenSnapSettings(file, next)
  } catch {
    // Keep suppression in memory even when the settings directory is read-only.
  }
  return next
}
