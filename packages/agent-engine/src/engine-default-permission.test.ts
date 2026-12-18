import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDefaultEngineCliSettings, type EngineCliSettings } from '@cowoo/shared'
import { afterEach, describe, expect, it } from 'vitest'
import {
  readEngineNativeDefaultPermission,
  resolveEngineDefaultPermission
} from './engine-default-permission.js'

const tempDirs: string[] = []

function makeHome() {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-engine-default-permission-'))
  tempDirs.push(dir)
  return dir
}

function settingsFor(engine: 'codex' | 'claude', extra: Partial<EngineCliSettings> = {}) {
  return { ...createDefaultEngineCliSettings()[engine], ...extra }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('engine default permission sync', () => {
  it('maps Codex yolo config to full-access and workspace-write config to auto', () => {
    const home = makeHome()
    const codexDir = join(home, '.codex')
    mkdirSync(codexDir)
    const settings = settingsFor('codex')

    writeFileSync(
      join(codexDir, 'config.toml'),
      'approval_policy = "never"\nsandbox_mode = "danger-full-access"\n'
    )
    expect(readEngineNativeDefaultPermission('codex', settings, home)).toBe('full-access')
    expect(resolveEngineDefaultPermission('codex', settings, home)).toBe('full-access')

    writeFileSync(
      join(codexDir, 'config.toml'),
      'approval_policy = "on-request"\nsandbox_mode = "workspace-write"\n'
    )
    expect(resolveEngineDefaultPermission('codex', settings, home)).toBe('auto')

    writeFileSync(join(codexDir, 'config.toml'), 'sandbox_mode = "read-only"\n')
    expect(resolveEngineDefaultPermission('codex', settings, home)).toBe('ask')
  })

  it('honors Codex profiles and CLI overrides over config.toml', () => {
    const home = makeHome()
    const codexDir = join(home, '.codex')
    mkdirSync(codexDir)
    writeFileSync(
      join(codexDir, 'config.toml'),
      'sandbox_mode = "read-only"\n\n[profiles.yolo]\napproval_policy = "never"\nsandbox_mode = "danger-full-access"\n'
    )
    const settings = settingsFor('codex', { extraArgs: '--profile yolo' })
    expect(resolveEngineDefaultPermission('codex', settings, home)).toBe('full-access')

    const override = settingsFor('codex', {
      extraArgs: '-c sandbox_mode="workspace-write" -a on-request'
    })
    expect(resolveEngineDefaultPermission('codex', override, home)).toBe('auto')
  })

  it('maps Claude settings defaultMode and permission flags', () => {
    const home = makeHome()
    const claudeDir = join(home, '.claude')
    mkdirSync(claudeDir)
    const settings = settingsFor('claude')

    writeFileSync(
      join(claudeDir, 'settings.json'),
      JSON.stringify({ permissions: { defaultMode: 'acceptEdits' } })
    )
    expect(resolveEngineDefaultPermission('claude', settings, home)).toBe('accept-edits')

    writeFileSync(
      join(claudeDir, 'settings.json'),
      JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } })
    )
    expect(resolveEngineDefaultPermission('claude', settings, home)).toBe('full-access')

    writeFileSync(
      join(claudeDir, 'settings.json'),
      JSON.stringify({ permissions: { defaultMode: 'plan' } })
    )
    expect(resolveEngineDefaultPermission('claude', settings, home)).toBe('ask')
    expect(
      resolveEngineDefaultPermission(
        'claude',
        settingsFor('claude', { extraArgs: '--dangerously-skip-permissions' }),
        home
      )
    ).toBe('full-access')
  })

  it('falls back to the Cowoo autoApprove default when native config is absent', () => {
    const home = makeHome()
    expect(resolveEngineDefaultPermission('codex', settingsFor('codex'), home)).toBe('auto')
    expect(
      resolveEngineDefaultPermission('codex', settingsFor('codex', { autoApprove: false }), home)
    ).toBe('ask')
    expect(resolveEngineDefaultPermission('codex', undefined, home)).toBe('auto')
  })
})
