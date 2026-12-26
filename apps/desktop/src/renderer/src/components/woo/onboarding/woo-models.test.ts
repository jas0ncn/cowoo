import { EngineProbeStatusSchema, type EngineModelCatalog } from '@cowoo/shared'
import { expect, it } from 'vitest'
import { chooseWooRuntime, recommendWoo, tierModel, wooEngineDefaults } from './woo-models'
const probes = ['claude', 'deepseek_harness'].map((engine) =>
  EngineProbeStatusSchema.parse({
    engine,
    transport: engine === 'claude' ? 'claude-sdk' : 'acp',
    available: true,
    executablePath: null,
    version: null
  })
)
const catalog: EngineModelCatalog = {
  engine: 'deepseek_harness',
  defaultModel: null,
  models: [
    { id: 'premium', label: 'V4 Pro' },
    { id: 'fast', label: 'V4 Flash' }
  ]
}
it('prefers discovered DeepSeek Flash and preserves the stronger option for explicit selection', () => {
  expect(
    recommendWoo(probes, {
      claude: { engine: 'claude', defaultModel: null, models: [{ id: 'haiku', label: 'Haiku' }] },
      deepseek_harness: catalog
    })
  ).toMatchObject({ engine: 'deepseek_harness', model: 'fast' })
  expect(tierModel(catalog, 'deep')).toBe('premium')
})
it('falls back to engine defaults and never selects an unavailable engine', () => {
  expect(recommendWoo(probes.slice(0, 1), { deepseek_harness: catalog })).toMatchObject({
    engine: 'claude',
    model: null
  })
  expect(recommendWoo([], { deepseek_harness: catalog })).toBeUndefined()
})

it('defaults new Woo engines to full access and preserves explicit permissions on model repair', () => {
  const saved = {
    engine: null,
    model: null,
    reasoning: null,
    permissionMode: 'ask',
    projectDirectory: '/projects',
    dailyReviewEnabled: true,
    dailyReviewTime: '09:00'
  } as const
  const catalogs = { deepseek_harness: catalog }
  const runtime = chooseWooRuntime(undefined, saved, probes, catalogs)!
  expect(runtime).toMatchObject({ engine: 'deepseek_harness', permissionMode: 'full-access' })
  const preferred = chooseWooRuntime(undefined, saved, probes, catalogs, true)
  expect(preferred?.engine).toBe('claude')
  expect(chooseWooRuntime(runtime, saved, probes, catalogs, true)).toBe(runtime)
  expect(chooseWooRuntime(undefined, runtime, probes, catalogs, true)).toBe(runtime)
  expect(chooseWooRuntime(undefined, saved, probes.slice(1), catalogs, true)).toEqual(runtime)
  expect(wooEngineDefaults('opencode').permissionMode).toBe('full-access')
  const stale = { ...runtime, model: 'removed', permissionMode: 'ask' as const }
  expect(chooseWooRuntime(undefined, stale, probes, catalogs)).toMatchObject({
    model: 'fast',
    permissionMode: 'ask'
  })
})
