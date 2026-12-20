import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDefaultEngineCliSettings } from '@cowoo/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  loadTraeModelCatalog,
  refreshTraeModels,
  resetTraeModelCache,
  resolveTraeReasoning
} from './trae-models.js'

afterEach(() => {
  resetTraeModelCache()
  vi.unstubAllEnvs()
})

describe('TRAE CLI App-Server model catalog and reasoning', () => {
  it('loads traecli.toml and models_cache.json from TRAE_HOME', async () => {
    const traeHome = await mkdtemp(join(tmpdir(), 'cowoo-trae-home-'))
    try {
      await writeFile(
        join(traeHome, 'traecli.toml'),
        'model = "trae-pro"\nmodel_reasoning_effort = "high"\n'
      )
      await writeFile(
        join(traeHome, 'models_cache.json'),
        JSON.stringify({
          models: [
            {
              slug: 'trae-pro',
              display_name: 'TRAE Pro',
              description: 'Deep reasoning model',
              context_window: 200000,
              supported_reasoning_levels: [
                { effort: 'low' },
                { effort: 'medium' },
                { effort: 'high' }
              ],
              default_reasoning_level: 'medium'
            },
            {
              slug: 'hidden-model',
              visibility: 'hidden'
            }
          ]
        })
      )
      vi.stubEnv('TRAE_HOME', traeHome)

      const catalog = loadTraeModelCatalog()
      expect(catalog).toEqual({
        engine: 'trae',
        defaultModel: 'trae-pro',
        models: [
          {
            id: 'trae-pro',
            label: 'TRAE Pro',
            description: 'Deep reasoning model',
            contextWindow: 200000,
            reasoningLevels: ['low', 'medium', 'high'],
            defaultReasoning: 'high'
          }
        ]
      })

      expect(resolveTraeReasoning(null, [{ model: 'trae-pro', effort: 'medium' }])).toEqual({
        model: 'trae-pro',
        effort: 'medium'
      })
      expect(
        resolveTraeReasoning('trae-pro', [{ model: 'trae-pro', effort: 'unsupported' }])
      ).toEqual({
        model: 'trae-pro'
      })
    } finally {
      await rm(traeHome, { recursive: true, force: true })
    }
  })

  it('refreshes paginated models via app-server, caches reasoning levels, and guides unauthenticated users', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cowoo-trae-refresh-'))
    const emptyHome = join(dir, 'empty-trae-home')
    const executable = join(dir, 'traecli.mjs')
    vi.stubEnv('TRAE_HOME', emptyHome)
    try {
      await writeFile(
        executable,
        `import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
if (args[0] !== 'app-server' || args[1] !== '-c' || args[2] !== 'features.memories=false') process.exit(2)
const mode = process.env.COWOO_TEST_TRAE_MODELS
createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line)
  if (msg.id === undefined) return
  if (msg.method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { traeHome: '/tmp/.trae' } }))
    return
  }
  if (msg.method === 'account/read') {
    const result = mode === 'signed-out'
      ? { account: null, requiresAuth: true }
      : { account: { id: 'u1' }, requiresAuth: false }
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }))
    return
  }
  if (msg.method === 'model/list') {
    if (mode === 'signed-out' || mode === 'empty-signed-in') {
      console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { data: [], nextCursor: null } }))
      return
    }
    const result = msg.params?.cursor
      ? {
          data: [
            {
              model: 'trae-fast',
              displayName: 'TRAE Fast',
              description: 'Fast mode',
              hidden: false,
              isDefault: false,
              supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }],
              defaultReasoningEffort: 'low'
            },
            {
              model: 'internal-hidden',
              displayName: 'Hidden',
              hidden: true,
              isDefault: false,
              supportedReasoningEfforts: [],
              defaultReasoningEffort: ''
            }
          ],
          nextCursor: null
        }
      : {
          data: [
            {
              model: 'trae-pro',
              displayName: 'TRAE Pro',
              description: 'Flagship',
              hidden: false,
              isDefault: true,
              supportedReasoningEfforts: [
                { reasoningEffort: 'low' },
                { reasoningEffort: 'medium' },
                { reasoningEffort: 'high' }
              ],
              defaultReasoningEffort: 'medium'
            }
          ],
          nextCursor: 'page-2'
        }
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }))
  }
})
`
      )
      const baseSettings = {
        ...createDefaultEngineCliSettings().trae,
        executableOverride: executable,
        extraArgs: '-c region=cn -c features.memories=true'
      }

      await expect(
        refreshTraeModels(executable, {
          ...baseSettings,
          env: { COWOO_TEST_TRAE_MODELS: 'signed-out' }
        })
      ).rejects.toThrow('Sign in to TRAE CLI with `traecli login` to view available models.')

      await expect(
        refreshTraeModels(executable, {
          ...baseSettings,
          env: { COWOO_TEST_TRAE_MODELS: 'empty-signed-in' }
        })
      ).resolves.toEqual({ engine: 'trae', defaultModel: null, models: [] })

      const catalog = await refreshTraeModels(executable, baseSettings)
      expect(catalog).toEqual({
        engine: 'trae',
        defaultModel: 'trae-pro',
        models: [
          {
            id: 'trae-pro',
            label: 'TRAE Pro',
            description: 'Flagship',
            reasoningLevels: ['low', 'medium', 'high'],
            defaultReasoning: 'medium'
          },
          {
            id: 'trae-fast',
            label: 'TRAE Fast',
            description: 'Fast mode',
            reasoningLevels: ['low', 'medium'],
            defaultReasoning: 'low'
          }
        ]
      })

      // Cached refreshed catalog backs resolveTraeReasoning even without ~/.trae/models_cache.json.
      expect(resolveTraeReasoning(null, [{ model: 'trae-pro', effort: 'high' }])).toEqual({
        model: 'trae-pro',
        effort: 'high'
      })
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  })
})
