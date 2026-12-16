import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { readScreenSnapSettings, writeScreenSnapSettings } from './screen-snap-settings-store.js'

it('recovers corrupt preferences and replaces settings atomically with private permissions', () => {
  const folder = mkdtempSync(join(tmpdir(), 'cowoo-screen-settings-'))
  try {
    const file = join(folder, 'settings.json')
    const defaults = readScreenSnapSettings(file)
    expect(defaults.shortcut).toBe('Alt+Space')
    writeFileSync(file, '{')
    expect(readScreenSnapSettings(file)).toEqual(defaults)
    const next = { ...defaults, shortcut: 'Command+Alt+K', enabled: false }
    writeScreenSnapSettings(file, next)
    expect(readScreenSnapSettings(file)).toEqual(next)
    expect(readdirSync(folder)).toEqual(['settings.json'])
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  } finally {
    rmSync(folder, { force: true, recursive: true })
  }
})
