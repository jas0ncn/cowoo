import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { ScreenSnapSettingsSchema, type ScreenSnapSettings } from '@cowoo/shared'

export function readScreenSnapSettings(file: string): ScreenSnapSettings {
  try {
    return ScreenSnapSettingsSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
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
