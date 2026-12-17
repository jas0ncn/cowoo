import { describe, expect, it } from 'vitest'
import { planPrune, releaseVersionOfKey } from './prune-r2-releases.mjs'

describe('releaseVersionOfKey', () => {
  it('extracts versions from macOS and Windows release assets', () => {
    expect(releaseVersionOfKey('releases/v0.13.2/Cowoo-0.13.2-macOS-arm64.dmg')).toBe('0.13.2')
    expect(releaseVersionOfKey('mac/Cowoo-0.10.1-macOS-x64.zip.blockmap')).toBe('0.10.1')
    expect(releaseVersionOfKey('mac/Cowoo-0.10.1-x64.zip.blockmap')).toBe('0.10.1')
    expect(releaseVersionOfKey('windows/Cowoo-0.13.3-Windows-x64.exe')).toBe('0.13.3')
    expect(releaseVersionOfKey('windows/Cowoo-0.13.3-Windows-x64.exe.blockmap')).toBe('0.13.3')
    expect(releaseVersionOfKey('windows/Cowoo-0.13.3-x64-Setup.exe')).toBe('0.13.3')
    expect(releaseVersionOfKey('windows/releases/v0.13.3/latest-Windows.yml')).toBe('0.13.3')
    expect(releaseVersionOfKey('windows/releases/v0.13.3/latest.yml')).toBe('0.13.3')
  })

  it('ignores mutable aliases and update feeds', () => {
    expect(releaseVersionOfKey('latest/Cowoo-macOS-arm64.dmg')).toBeNull()
    expect(releaseVersionOfKey('latest/Cowoo-arm64.dmg')).toBeNull()
    expect(releaseVersionOfKey('latest/Cowoo-Windows-x64.exe')).toBeNull()
    expect(releaseVersionOfKey('latest/Cowoo-Windows-x64-Setup.exe')).toBeNull()
    expect(releaseVersionOfKey('mac/latest-macOS.yml')).toBeNull()
    expect(releaseVersionOfKey('mac/latest-mac.yml')).toBeNull()
    expect(releaseVersionOfKey('windows/latest-Windows.yml')).toBeNull()
    expect(releaseVersionOfKey('windows/latest.yml')).toBeNull()
    expect(
      releaseVersionOfKey('windows/preview/0.13.3-482ff9d/Cowoo-0.13.3-x64-Setup.exe')
    ).toBeNull()
  })
})

describe('planPrune', () => {
  const entries = [
    { key: 'mac/Cowoo-0.9.5-macOS-arm64.dmg', size: 10 },
    { key: 'mac/Cowoo-0.10.1-macOS-arm64.dmg', size: 20 },
    { key: 'mac/Cowoo-0.12.0-macOS-arm64.dmg', size: 30 },
    { key: 'mac/Cowoo-0.13.3-macOS-arm64.dmg', size: 40 },
    { key: 'windows/Cowoo-0.9.5-Windows-x64.exe', size: 50 },
    { key: 'windows/Cowoo-0.13.3-Windows-x64.exe', size: 60 },
    { key: 'mac/latest-macOS.yml', size: 1 },
    { key: 'latest/Cowoo-macOS-arm64.dmg', size: 1 }
  ]

  it('keeps the newest versions per semver order, not per key order', () => {
    const { retained, pruned } = planPrune(entries, { keep: 2 })
    expect(retained).toEqual(['0.13.3', '0.12.0'])
    expect(pruned.map((group) => group.version)).toEqual(['0.10.1', '0.9.5'])
  })

  it('prunes both platforms and never returns alias or feed keys', () => {
    const { pruned } = planPrune(entries, { keep: 2 })
    const keys = pruned.flatMap((group) => group.keys)
    expect(keys).toEqual([
      'mac/Cowoo-0.10.1-macOS-arm64.dmg',
      'mac/Cowoo-0.9.5-macOS-arm64.dmg',
      'windows/Cowoo-0.9.5-Windows-x64.exe'
    ])
    expect(pruned.find((group) => group.version === '0.9.5')?.bytes).toBe(60)
  })

  it('retains the version being published even when it is older than the window', () => {
    const { retained, pruned } = planPrune(entries, { keep: 1, currentVersion: '0.9.5' })
    expect(retained).toContain('0.9.5')
    expect(pruned.map((group) => group.version)).toEqual(['0.12.0', '0.10.1'])
  })

  it('prunes nothing when the bucket holds fewer versions than the window', () => {
    const { pruned } = planPrune(entries, { keep: 10 })
    expect(pruned).toEqual([])
  })
})
