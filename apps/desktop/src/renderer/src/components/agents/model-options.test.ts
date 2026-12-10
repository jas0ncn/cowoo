import type { EngineModelCatalog } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { defaultModelOptionId, filterModelOptions, modelOptions } from './model-options'

const catalog: EngineModelCatalog = {
  engine: 'codex',
  defaultModel: 'swift',
  models: [
    { id: 'swift', label: 'Swift', description: 'Fast coding model' },
    { id: 'deep-v2', label: 'Deep', description: 'Long context' }
  ]
}

describe('model choices', () => {
  it.each(['cursor', 'deepseek_harness'] as const)(
    'keeps native inheritance and an explicit selection of the current %s model available',
    (engine) => {
      const engineCatalog = { ...catalog, engine }
      expect(defaultModelOptionId(engineCatalog)).toBeNull()
      expect(
        modelOptions(null, engineCatalog, 'Engine Default').map((option) => option.value)
      ).toEqual([null, 'swift', 'deep-v2'])
    }
  )

  it('preserves a configured model that is absent from the current catalog without duplicating a default row', () => {
    expect(modelOptions('legacy-model', catalog, 'Default (Swift)')).toEqual([
      { value: 'legacy-model', label: 'legacy-model' },
      { value: 'swift', label: 'Swift', description: 'Fast coding model' },
      { value: 'deep-v2', label: 'Deep', description: 'Long context' }
    ])
    expect(
      modelOptions('swift', catalog, 'Default').filter((option) => option.value === 'swift')
    ).toHaveLength(1)
    expect(modelOptions(null, undefined, 'Default')).toEqual([{ value: null, label: 'Default' }])
  })

  it('searches names and descriptions', () => {
    const options = modelOptions(null, catalog, 'Default (Swift)')
    expect(filterModelOptions(options, '  DEEP  v2  ').map((option) => option.value)).toEqual([
      'deep-v2'
    ])
    expect(filterModelOptions(options, 'long context').map((option) => option.value)).toEqual([
      'deep-v2'
    ])
    expect(filterModelOptions(options, 'swift').map((option) => option.value)).toEqual(['swift'])
    expect(filterModelOptions(options, 'missing')).toEqual([])
  })
})
