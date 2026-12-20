import type { Agent, EngineModelCatalog } from '@cowoo/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  composerReasoningModel,
  selectedTurnReasoning,
  setComposerEffort,
  useComposerEfforts
} from './composer-reasoning'

const { getEngineSettings } = vi.hoisted(() => ({ getEngineSettings: vi.fn() }))
vi.mock('./engine-settings-store', () => ({
  useEngineSettingsStore: { getState: getEngineSettings }
}))

const agent = { id: 'agent', engine: 'codex', model: null } as Agent
const catalog: EngineModelCatalog = {
  engine: 'codex',
  defaultModel: 'first',
  models: [
    { id: 'first', label: 'First', reasoningLevels: ['low', 'high'], defaultReasoning: 'low' },
    { id: 'second', label: 'Second', reasoningLevels: ['medium', 'high'] }
  ]
}

beforeEach(() => {
  useComposerEfforts.setState({}, true)
  getEngineSettings.mockReturnValue({
    modelCatalogs: { codex: catalog },
    engineSettings: { codex: { defaultModel: null } }
  })
})

describe('composer reasoning', () => {
  it('keeps explicit choices separate by conversation, agent and resolved model', () => {
    const first = composerReasoningModel(agent, catalog, 'thread-a', null)
    const secondAgent = { ...agent, id: 'other-agent' }
    const secondModel = { ...agent, model: 'second' }
    const second = composerReasoningModel(secondModel, catalog, 'thread-a', null)
    setComposerEffort(first.key, 'high')
    setComposerEffort(second.key, 'medium')

    expect(selectedTurnReasoning(agent, 'thread-a')).toEqual({ model: 'first', effort: 'high' })
    expect(selectedTurnReasoning(secondModel, 'thread-a')).toEqual({
      model: 'second',
      effort: 'medium'
    })
    expect(selectedTurnReasoning(agent, 'thread-b')).toBeUndefined()
    expect(selectedTurnReasoning(secondAgent, 'thread-a')).toBeUndefined()
    setComposerEffort(first.key, undefined)
    expect(selectedTurnReasoning(agent, 'thread-a')).toBeUndefined()
    expect(selectedTurnReasoning(secondModel, 'thread-a')).toEqual({
      model: 'second',
      effort: 'medium'
    })
  })

  it('uses the engine model override and never sends a missing or unsupported effort', () => {
    getEngineSettings.mockReturnValue({
      modelCatalogs: { codex: catalog },
      engineSettings: { codex: { defaultModel: 'second' } }
    })
    const { key } = composerReasoningModel(agent, catalog, 'thread', 'second')
    expect(selectedTurnReasoning(agent, 'thread')).toBeUndefined()
    setComposerEffort(key, 'low')
    expect(selectedTurnReasoning(agent, 'thread')).toBeUndefined()
    setComposerEffort(key, 'high')
    expect(selectedTurnReasoning(agent, 'thread')).toEqual({ model: 'second', effort: 'high' })
  })

  it('enables composer reasoning selection for TRAE CLI', () => {
    const traeAgent = { id: 'trae-agent', engine: 'trae', model: null } as Agent
    const traeCatalog: EngineModelCatalog = { ...catalog, engine: 'trae' }
    getEngineSettings.mockReturnValue({
      modelCatalogs: { trae: traeCatalog },
      engineSettings: { trae: { defaultModel: null } }
    })
    const { key } = composerReasoningModel(traeAgent, traeCatalog, 'thread-trae', null)
    setComposerEffort(key, 'high')
    expect(selectedTurnReasoning(traeAgent, 'thread-trae')).toEqual({
      model: 'first',
      effort: 'high'
    })
  })
})
