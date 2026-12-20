import { createDefaultEngineCliSettings } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { agentEngine, refreshEngineModels } from './engine-registry.js'
import { resolveTurnModel } from './turn-reasoning.js'
import { createEngineAdapters } from './transport-registry.js'

const engines = [
  ['claude', 'claude-sdk', 'claude', [], true],
  ['codex', 'codex-app-server', 'codex', [], true],
  ['antigravity', 'acp', 'agy', ['acp'], true],
  ['pi', 'pi-rpc', 'pi', [], true],
  ['opencode', 'acp', 'opencode', ['acp'], true],
  ['cursor', 'acp', 'agent', ['acp'], true],
  ['deepseek_harness', 'acp', 'dsh', ['--profile', 'acp'], true],
  ['codebuddy', 'acp', 'codebuddy', ['--acp'], false],
  ['trae', 'codex-app-server', 'traecli', [], true],
  ['acp_custom', 'acp', null, ['acp'], false],
  ['custom:Example', 'acp', null, [], false]
] as const

describe('agent engine registry', () => {
  const adapters = createEngineAdapters()
  const settings = createDefaultEngineCliSettings()

  it.each(engines)(
    'resolves %s and its transport, CLI defaults and model capability',
    async (engine, transport, command, args, discovery) => {
      const definition = agentEngine(engine)
      expect(definition).toMatchObject({ transport, command, args })
      expect(adapters[definition.transport].transport).toBe(transport)
      expect(Boolean(definition.models?.refresh)).toBe(discovery)

      if (!discovery) {
        await expect(
          refreshEngineModels(engine, settings[engine] ?? settings.acp_custom)
        ).rejects.toThrow('Model discovery is not supported for this engine.')
      }
    }
  )

  it.each(['claude', 'opencode', 'antigravity', 'cursor', 'deepseek_harness'] as const)(
    'resolves the selected reasoning effort for %s turns',
    (engine) => {
      expect(
        resolveTurnModel(engine, 'provider/model', {
          model: 'provider/model',
          effort: 'high'
        })
      ).toEqual({ model: 'provider/model', effort: 'high' })
    }
  )
})
