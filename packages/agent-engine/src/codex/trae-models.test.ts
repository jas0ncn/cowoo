import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
  it('loads $TRAE_HOME/cli/models_cache.json, respects backend_is_default, and supports max/xhigh efforts', async () => {
    const traeHome = await mkdtemp(join(tmpdir(), 'cowoo-trae-home-'))
    try {
      await mkdir(join(traeHome, 'cli'), { recursive: true })
      await writeFile(join(traeHome, 'traecli.toml'), '# default config without explicit model\n')
      await writeFile(
        join(traeHome, 'cli', 'models_cache.json'),
        JSON.stringify({
          models: [
            {
              slug: 'trae-standard',
              description: 'Balanced model',
              visibility: 'list',
              context_window: 256000,
              supported_reasoning_levels: [
                { effort: 'low' },
                { effort: 'medium' },
                { effort: 'high' },
                { effort: 'max' },
                { effort: 'xhigh' }
              ],
              default_reasoning_level: 'high',
              business_metadata: { backend_is_default: true }
            },
            {
              slug: 'trae-fast',
              display_name: 'TRAE Fast',
              visibility: 'list',
              supported_reasoning_levels: [],
              business_metadata: { backend_is_default: false }
            },
            {
              slug: 'hidden-model',
              visibility: 'hidden'
            }
          ]
        })
      )
      vi.stubEnv('TRAE_HOME', traeHome)
      vi.stubEnv('TRAECLI_HOME', '')

      const catalog = loadTraeModelCatalog()
      expect(catalog).toEqual({
        engine: 'trae',
        defaultModel: 'trae-standard',
        models: [
          {
            id: 'trae-standard',
            label: 'trae-standard',
            description: 'Balanced model',
            contextWindow: 256000,
            reasoningLevels: ['low', 'medium', 'high', 'max', 'xhigh'],
            defaultReasoning: 'high'
          },
          {
            id: 'trae-fast',
            label: 'TRAE Fast'
          }
        ]
      })

      expect(resolveTraeReasoning(null, [{ model: 'trae-standard', effort: 'max' }])).toEqual({
        model: 'trae-standard',
        effort: 'max'
      })
      expect(resolveTraeReasoning(null, [{ model: 'trae-standard', effort: 'xhigh' }])).toEqual({
        model: 'trae-standard',
        effort: 'xhigh'
      })
      expect(
        resolveTraeReasoning('trae-standard', [{ model: 'trae-standard', effort: 'unsupported' }])
      ).toEqual({
        model: 'trae-standard'
      })
    } finally {
      await rm(traeHome, { recursive: true, force: true })
    }
  })

  it('prefers $TRAECLI_HOME/models_cache.json over $TRAE_HOME/cli and $TRAE_HOME fallbacks', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-trae-precedence-'))
    const traeHome = join(root, 'trae-home')
    const cliHome = join(root, 'traecli-home')
    try {
      await mkdir(join(traeHome, 'cli'), { recursive: true })
      await mkdir(cliHome, { recursive: true })
      await writeFile(
        join(traeHome, 'models_cache.json'),
        JSON.stringify({ models: [{ slug: 'legacy-root', visibility: 'list' }] })
      )
      await writeFile(
        join(traeHome, 'cli', 'models_cache.json'),
        JSON.stringify({ models: [{ slug: 'cli-subdir', visibility: 'list' }] })
      )
      await writeFile(
        join(cliHome, 'models_cache.json'),
        JSON.stringify({ models: [{ slug: 'cli-env-override', visibility: 'list' }] })
      )

      vi.stubEnv('TRAE_HOME', traeHome)
      vi.stubEnv('TRAECLI_HOME', cliHome)
      expect(loadTraeModelCatalog().models.map((m) => m.id)).toEqual(['cli-env-override'])

      vi.stubEnv('TRAECLI_HOME', '')
      expect(loadTraeModelCatalog().models.map((m) => m.id)).toEqual(['cli-subdir'])

      await rm(join(traeHome, 'cli', 'models_cache.json'))
      expect(loadTraeModelCatalog().models.map((m) => m.id)).toEqual(['legacy-root'])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('refreshes paginated models via app-server, supports backend_is_default & max effort, and guides unauthenticated users', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cowoo-trae-refresh-'))
    const emptyHome = join(dir, 'empty-trae-home')
    const executable = join(dir, 'traecli.mjs')
    vi.stubEnv('TRAE_HOME', emptyHome)
    vi.stubEnv('TRAECLI_HOME', '')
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
              id: 'internal-id-2',
              model: 'trae-fast',
              displayName: 'TRAE Fast',
              description: 'Fast mode',
              hidden: false,
              isDefault: false,
              supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }],
              defaultReasoningEffort: 'low'
            },
            {
              id: 'internal-id-3',
              model: 'hidden-entry',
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
              id: 'internal-id-1',
              model: 'trae-pro',
              displayName: 'TRAE Pro',
              description: 'Flagship',
              contextWindow: 256000,
              hidden: false,
              isDefault: false,
              businessMetadata: { backend_is_default: true },
              supportedReasoningEfforts: [
                { reasoningEffort: 'low' },
                { reasoningEffort: 'medium' },
                { reasoningEffort: 'high' },
                { reasoningEffort: 'max' }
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
            contextWindow: 256000,
            reasoningLevels: ['low', 'medium', 'high', 'max'],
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

      expect(resolveTraeReasoning(null, [{ model: 'trae-pro', effort: 'max' }])).toEqual({
        model: 'trae-pro',
        effort: 'max'
      })
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  })
})
