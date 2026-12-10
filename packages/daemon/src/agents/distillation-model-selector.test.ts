import { describe, expect, it } from 'vitest'
import {
  createDefaultGrowthSettings,
  type EngineModelCatalog,
  type EngineQuotaSnapshot
} from '@cowoo/shared'
import {
  isEngineQuotaExhausted,
  resolveDistillationTarget,
  selectLowestActiveReasoning
} from './distillation-model-selector.js'

function makeQuotaSnapshot(
  engine: EngineQuotaSnapshot['engine'],
  overrides: Partial<EngineQuotaSnapshot> = {}
): EngineQuotaSnapshot {
  return {
    engine,
    status: 'ok',
    session: { usedPercent: 20, windowMinutes: 300, resetsAt: null },
    weekly: { usedPercent: 10, windowMinutes: 10080, resetsAt: null },
    buckets: [],
    accountLabel: null,
    planLabel: null,
    errorCode: null,
    errorMessage: null,
    updatedAt: 1000,
    retryAt: null,
    ...overrides
  }
}

describe('distillation-model-selector', () => {
  it('reuses agent engine and model in agent_default mode and lowers reasoning to lowest active', () => {
    const catalogs: Partial<Record<'claude' | 'codex', EngineModelCatalog>> = {
      codex: {
        engine: 'codex',
        defaultModel: 'gpt-5.4',
        models: [
          {
            id: 'gpt-5.4',
            label: 'GPT-5.4',
            reasoningLevels: ['none', 'low', 'medium', 'high']
          }
        ]
      }
    }

    const target = resolveDistillationTarget({
      agent: {
        engine: 'codex',
        model: 'gpt-5.4',
        reasoning: { model: 'gpt-5.4', effort: 'high' }
      },
      settings: createDefaultGrowthSettings(),
      catalogs
    })

    expect(target).toEqual({
      engine: 'codex',
      model: 'gpt-5.4',
      effort: 'low',
      source: 'agent_default'
    })
  })

  it('uses custom engine and model in custom mode and picks lowest active reasoning', () => {
    const catalogs: EngineModelCatalog[] = [
      {
        engine: 'codex',
        defaultModel: 'gpt-5.4-mini',
        models: [
          {
            id: 'gpt-5.4-mini',
            label: 'GPT-5.4 Mini',
            reasoningLevels: ['medium', 'high']
          }
        ]
      }
    ]

    const target = resolveDistillationTarget({
      agent: { engine: 'claude', model: 'claude-opus-4-6', reasoning: null },
      settings: {
        engineMode: 'custom',
        customEngine: 'codex',
        customModel: 'gpt-5.4-mini'
      },
      catalogs
    })

    expect(target).toEqual({
      engine: 'codex',
      model: 'gpt-5.4-mini',
      effort: 'medium',
      source: 'custom'
    })
  })

  it('matches known lightweight models and rejects false positives like minimax-m2.5 and minicpm', () => {
    const cases: Array<{ id: string; label: string; shouldMatch: boolean }> = [
      { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini', shouldMatch: true },
      { id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5', shouldMatch: true },
      { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite', shouldMatch: true },
      { id: 'gemini-2.5-flash-preview', label: 'Gemini 2.5 Flash Preview', shouldMatch: true },
      { id: 'minimax-m2.5', label: 'MiniMax M2.5', shouldMatch: false },
      { id: 'minicpm', label: 'MiniCPM', shouldMatch: false },
      { id: 'minicpm-v-2.6', label: 'MiniCPM-V 2.6', shouldMatch: false },
      { id: 'claude-opus-4-6', label: 'Claude Opus 4.6', shouldMatch: false }
    ]

    for (const testCase of cases) {
      const target = resolveDistillationTarget({
        agent: { engine: 'claude', model: 'claude-opus-4-6', reasoning: null },
        settings: { engineMode: 'auto_lightweight', customEngine: null, customModel: null },
        catalogs: [
          {
            engine: 'claude',
            defaultModel: 'claude-opus-4-6',
            models: [{ id: testCase.id, label: testCase.label }]
          }
        ]
      })

      if (testCase.shouldMatch) {
        expect(target.source).toBe('auto_lightweight')
        expect(target.model).toBe(testCase.id)
      } else {
        expect(target.source).toBe('fallback')
        expect(target.model).toBe('claude-opus-4-6')
      }
    }
  })

  it('prefers the target agent own engine before searching other catalogs', () => {
    const target = resolveDistillationTarget({
      agent: { engine: 'codex', model: 'gpt-5.4', reasoning: null },
      settings: { engineMode: 'auto_lightweight', customEngine: null, customModel: null },
      catalogs: {
        claude: {
          engine: 'claude',
          defaultModel: 'claude-sonnet-4-6',
          models: [{ id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5' }]
        },
        codex: {
          engine: 'codex',
          defaultModel: 'gpt-5.4',
          models: [
            { id: 'gpt-5.4', label: 'GPT-5.4' },
            {
              id: 'gpt-5.4-mini',
              label: 'GPT-5.4 Mini',
              reasoningLevels: ['none', 'low', 'high']
            }
          ]
        }
      }
    })

    expect(target).toEqual({
      engine: 'codex',
      model: 'gpt-5.4-mini',
      effort: 'low',
      source: 'auto_lightweight'
    })
  })

  it('skips engines with exhausted quota when searching other catalogs', () => {
    const target = resolveDistillationTarget({
      agent: { engine: 'cursor', model: 'composer-1', reasoning: null },
      settings: { engineMode: 'auto_lightweight', customEngine: null, customModel: null },
      catalogs: {
        cursor: {
          engine: 'cursor',
          defaultModel: 'composer-1',
          models: [{ id: 'composer-1', label: 'Composer 1' }]
        },
        claude: {
          engine: 'claude',
          defaultModel: 'claude-sonnet-4-6',
          models: [{ id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5' }]
        },
        antigravity: {
          engine: 'antigravity',
          defaultModel: 'gemini-2.5-pro',
          models: [{ id: 'gemini-2.5-flash-preview', label: 'Gemini 2.5 Flash Preview' }]
        }
      },
      quotas: [
        makeQuotaSnapshot('claude', {
          session: { usedPercent: 96, windowMinutes: 300, resetsAt: null }
        }),
        makeQuotaSnapshot('antigravity', {
          session: { usedPercent: 40, windowMinutes: 300, resetsAt: null }
        })
      ]
    })

    expect(target).toEqual({
      engine: 'antigravity',
      model: 'gemini-2.5-flash-preview',
      source: 'auto_lightweight'
    })
  })

  it('ranks balanced lightweight ahead of nano/lite and prefers newer parsed versions', () => {
    const antigravityTarget = resolveDistillationTarget({
      agent: { engine: 'antigravity', model: 'gemini-2.5-pro', reasoning: null },
      settings: { engineMode: 'auto_lightweight', customEngine: null, customModel: null },
      catalogs: {
        antigravity: {
          engine: 'antigravity',
          defaultModel: 'gemini-2.5-pro',
          models: [
            { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite' },
            { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
            { id: 'gemini-2.5-flash-preview', label: 'Gemini 2.5 Flash Preview' }
          ]
        }
      }
    })
    expect(antigravityTarget.model).toBe('gemini-2.5-flash-preview')

    const claudeTarget = resolveDistillationTarget({
      agent: { engine: 'claude', model: 'claude-opus-4-6', reasoning: null },
      settings: { engineMode: 'auto_lightweight', customEngine: null, customModel: null },
      catalogs: {
        claude: {
          engine: 'claude',
          defaultModel: 'claude-opus-4-6',
          models: [
            { id: 'claude-3-5-haiku-20241022', label: 'Claude 3.5 Haiku' },
            { id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5' }
          ]
        }
      }
    })
    expect(claudeTarget.model).toBe('claude-haiku-4-5-20251001')

    const codexTarget = resolveDistillationTarget({
      agent: { engine: 'codex', model: 'gpt-5.4', reasoning: null },
      settings: { engineMode: 'auto_lightweight', customEngine: null, customModel: null },
      catalogs: {
        codex: {
          engine: 'codex',
          defaultModel: 'gpt-5.4',
          models: [
            { id: 'gpt-5.5-nano', label: 'GPT-5.5 Nano' },
            { id: 'gpt-5-mini', label: 'GPT-5 Mini' },
            { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini' }
          ]
        }
      }
    })
    expect(codexTarget.model).toBe('gpt-5.4-mini')
  })

  it('detects exhausted quota at remainingPercent <= 5 and selects lowest active reasoning', () => {
    const quotas = [
      makeQuotaSnapshot('claude', {
        weekly: { usedPercent: 95, windowMinutes: 10080, resetsAt: null }
      }),
      makeQuotaSnapshot('codex', {
        session: { usedPercent: 94, windowMinutes: 300, resetsAt: null }
      })
    ]

    expect(isEngineQuotaExhausted('claude', quotas)).toBe(true)
    expect(isEngineQuotaExhausted('codex', quotas)).toBe(false)

    expect(
      selectLowestActiveReasoning({
        id: 'm1',
        label: 'M1',
        reasoningLevels: ['none', 'minimal', 'low', 'high']
      })
    ).toBe('low')
    expect(
      selectLowestActiveReasoning({
        id: 'm2',
        label: 'M2',
        reasoningLevels: ['none', 'minimal', 'high']
      })
    ).toBe('minimal')
    expect(
      selectLowestActiveReasoning({
        id: 'm3',
        label: 'M3',
        reasoningLevels: ['none']
      })
    ).toBeUndefined()
  })
})
