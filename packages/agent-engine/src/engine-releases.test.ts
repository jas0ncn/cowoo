import { afterEach, expect, it, vi } from 'vitest'
import type { EngineKind, EngineProbeStatus } from '@cowoo/shared'
import { checkEngineUpdates } from './engine-cli-probe.js'
import { agentEngine } from './engine-registry.js'
import { hasNewerRelease } from './engine-releases.js'

function probe(engine: EngineKind, version: string | null): EngineProbeStatus {
  return {
    engine,
    available: !!version,
    executablePath: version && 'cli',
    transport: agentEngine(engine).transport,
    version
  }
}

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['2.1.99 (Claude Code)', '2.1.100', false, true],
  ['codex-cli 1.0.0-alpha.2', '1.0.0', false, true],
  ['traecli 0.225.0', '0.226.0', false, true],
  ['traecli 0.225.0', '0.225.0', false, false],
  ['1.9.10', '1.9.9', false, false],
  ['v1.0.1+local', '1.0.1', false, false],
  ['custom-dev-build', '1.0.1', false, false],
  ['2026.01.28-fd13201', '2026.12.04-3564be9', true, true],
  ['2026.12.04-0000000', '2026.12.04-3564be9', true, false]
] as const)('compares %s to %s', (installed, latest, cursor, expected) => {
  expect(hasNewerRelease(installed, latest, cursor)).toBe(expected)
})

it('isolates release failures and skips missing and unsupported engines', async () => {
  const fetchRelease = vi.fn(async (url: string) => {
    if (url.includes('openai')) throw new Error('offline')
    if (url.includes('cursor.com'))
      return new Response(
        'DOWNLOAD_URL="https://downloads.cursor.com/lab/2026.12.04-3564be9/${OS}/${ARCH}/agent-cli-package.tar.gz"'
      )
    return Response.json({ version: '1.2.3' })
  })
  vi.stubGlobal('fetch', fetchRelease)
  const updates = await checkEngineUpdates([
    probe('claude', '1.0.0 (Claude Code)'),
    probe('codex', 'codex-cli 1.0.0'),
    probe('cursor', '2026.11.20-abc'),
    probe('pi', '1.2.3'),
    probe('antigravity', '1.2.3'),
    probe('opencode', null),
    probe('custom:test', '1.0.0')
  ])

  expect(updates).toEqual([
    { engine: 'claude', installedVersion: '1.0.0 (Claude Code)', latestVersion: '1.2.3' },
    { engine: 'cursor', installedVersion: '2026.11.20-abc', latestVersion: '2026.12.04-3564be9' }
  ])
  expect(fetchRelease.mock.calls.flat().join(' ')).not.toMatch(/opencode|custom:test/)
  expect(agentEngine('opencode').latestVersion).toBeTypeOf('function')
})

it('checks OpenCode v2 releases through the v2 release manifest', async () => {
  const fetchRelease = vi.fn(async (url: string) => {
    expect(url).toBe('https://opencode.ai/update/api/latest/cli/npm')
    return Response.json({ version: '2.5.1' })
  })
  vi.stubGlobal('fetch', fetchRelease)
  await expect(checkEngineUpdates([probe('opencode', '1.19.6')])).resolves.toEqual([
    { engine: 'opencode', installedVersion: '1.19.6', latestVersion: '2.5.1' }
  ])
})

it('checks TRAE CLI releases through the official public CDN manifest', async () => {
  const fetchRelease = vi.fn(async (url: string) => {
    expect(url).toBe(
      'https://lf-cdn.trae.com.cn/obj/trae-com-cn/trae-cli/v2/public/stable/latest.json'
    )
    return Response.json({ version: '0.226.0' })
  })
  vi.stubGlobal('fetch', fetchRelease)
  await expect(checkEngineUpdates([probe('trae', 'traecli 0.225.0')])).resolves.toEqual([
    { engine: 'trae', installedVersion: 'traecli 0.225.0', latestVersion: '0.226.0' }
  ])
})
