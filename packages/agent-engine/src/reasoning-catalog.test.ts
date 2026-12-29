import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDefaultEngineCliSettings } from '@cowoo/shared'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { refreshCodexModels } from './codex/codex-models.js'
const request = vi.hoisted(() => vi.fn())
vi.mock('./jsonrpc-stdio-client.js', () => ({
  JsonRpcStdioClient: class {
    request = request
    notify() {}
    close() {}
  }
}))
import { cacheReasoningCatalog } from './reasoning-catalog.js'
import {
  resolveTurnModel,
  validateTurnReasoning,
  UnsupportedReasoningError
} from './turn-reasoning.js'

let dir: string
const preference = { model: 'default', effort: 'ultra' }
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'reasoning-'))
  vi.stubEnv('CODEX_HOME', dir)
  vi.stubEnv('TRAE_HOME', dir)
  vi.stubEnv('TRAECLI_HOME', dir)
  writeFileSync(join(dir, 'config.toml'), '')
  writeFileSync(
    join(dir, 'models_cache.json'),
    JSON.stringify({
      models: [{ slug: 'default', supported_reasoning_levels: [{ effort: 'low' }] }]
    })
  )
})
afterEach(() => {
  for (const engine of ['codex', 'trae', 'pi'] as const) cacheReasoningCatalog(engine)
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

it('uses the live app-server default and replaces stale efforts', async () => {
  request.mockResolvedValueOnce({}).mockResolvedValueOnce({
    data: [
      {
        model: 'default',
        displayName: 'Default',
        isDefault: true,
        supportedReasoningEfforts: [{ reasoningEffort: 'ultra' }]
      }
    ],
    nextCursor: null
  })

  await refreshCodexModels(process.execPath, createDefaultEngineCliSettings().codex)
  expect(resolveTurnModel('codex', null, preference)).toEqual(preference)
  expect(() => validateTurnReasoning('codex', null, { ...preference, effort: 'low' })).toThrow(
    UnsupportedReasoningError
  )
})

it('pins only a known pair before discovery and honors a configured model', () => {
  const low = { model: 'default', effort: 'low' }
  expect(resolveTurnModel('codex', null, low)).toEqual(low)
  expect(() => validateTurnReasoning('codex', null, preference)).toThrow(UnsupportedReasoningError)
  expect(() => validateTurnReasoning('codex', null, { ...low, model: 'unknown' })).toThrow(
    UnsupportedReasoningError
  )
  writeFileSync(join(dir, 'config.toml'), 'model = "another"')
  expect(resolveTurnModel('codex', null, low)).toEqual({ model: null })
})

it.each(['codex', 'trae', 'pi'] as const)(
  'checks the discovered model and effort for %s',
  (engine) => {
    cacheReasoningCatalog(engine, {
      engine,
      defaultModel: 'default',
      models: ['default', 'other'].map((id) => ({ id, label: id, reasoningLevels: ['ultra'] }))
    })
    expect(resolveTurnModel(engine, null, preference)).toEqual(preference)
    expect(() => validateTurnReasoning(engine, 'other', preference)).toThrow(
      UnsupportedReasoningError
    )
    expect(() => validateTurnReasoning(engine, null, { ...preference, model: 'other' })).toThrow(
      UnsupportedReasoningError
    )
    expect(() => validateTurnReasoning(engine, null, { ...preference, effort: 'invalid' })).toThrow(
      UnsupportedReasoningError
    )
  }
)
