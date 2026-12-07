import { describe, expect, it } from 'vitest'
import { parseAgyModelsOutput } from './acp/antigravity-models.js'
import { parseClaudeSettingsModels } from './claude-code/claude-models.js'
import { parseCodexConfigModels } from './codex/codex-models.js'

describe('engine-model-catalog parsers', () => {
  it('parses magpie modelPicker options and resolves sonnet alias from ~/.claude/settings.json', () => {
    const catalog = parseClaudeSettingsModels({
      model: 'sonnet',
      modelPicker: {
        options: [
          { model: 'auto/gpt-6.1-terra', label: 'GPT-6.1 Terra', description: 'via magpie' },
          { model: 'codex/gpt-6.2-sol', label: 'GPT-6.2-Sol' }
        ]
      },
      env: {
        ANTHROPIC_DEFAULT_SONNET_MODEL: 'auto/gpt-6.1-terra',
        CLAUDE_CODE_MAX_CONTEXT_TOKENS: '500000'
      }
    })
    expect(catalog.defaultModel).toBe('auto/gpt-6.1-terra')
    expect(catalog.models.map((m) => m.id)).toEqual(['auto/gpt-6.1-terra', 'codex/gpt-6.2-sol'])
    expect(catalog.models[0]?.contextWindow).toBe(500_000)
  })

  it('parses Codex config.toml and external model_catalog_json', () => {
    const catalog = parseCodexConfigModels(
      'model = "gpt-6.1-sol"\nmodel_catalog_json = "/mock/models.json"\n',
      () =>
        JSON.stringify({
          models: [
            {
              slug: 'gpt-6.1-sol',
              display_name: 'GPT-6.1-Sol',
              visibility: 'list',
              supported_reasoning_levels: [{ effort: 'low' }, { effort: 'ultra' }],
              default_reasoning_level: 'low',
              context_window: 272000
            },
            {
              slug: 'gpt-6.2-sol',
              display_name: 'GPT-6.2-Sol',
              visibility: 'list',
              context_window: 500000
            },
            { slug: 'hidden-model', display_name: 'Hidden', visibility: 'hidden' }
          ]
        })
    )
    expect(catalog.defaultModel).toBe('gpt-6.1-sol')
    expect(catalog.models.map((m) => m.id)).toEqual(['gpt-6.1-sol', 'gpt-6.2-sol'])
    expect(catalog.models[0]?.reasoningLevels).toEqual(['low', 'ultra'])
    expect(catalog.models[0]?.defaultReasoning).toBe('low')
    expect(catalog.models[0]?.contextWindow).toBe(272_000)
    expect(catalog.models[1]?.contextWindow).toBe(500_000)
  })

  it('parses tab-separated agy models output', () => {
    const catalog = parseAgyModelsOutput(
      'Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n'
    )
    expect(catalog.defaultModel).toBe('gemini-4-neon-high')
    expect(catalog.models).toHaveLength(2)
    expect(catalog.models[1]).toEqual({
      id: 'claude-opus-5-5-high',
      label: 'Claude Opus 5.5 (High)'
    })
  })
})
