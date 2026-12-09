import { resolveThreadAgent, type Agent, type Thread } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { findMentionedAgents } from './composer-mention-parser'

const AGENTS = [
  { id: 'a1', name: 'Lead', engine: 'claude', model: 'opus', permissionMode: 'ask' },
  { id: 'a2', name: 'FE', engine: 'codex', model: 'gpt-5.4', permissionMode: 'auto' },
  { id: 'a3', name: 'BE', engine: 'claude', model: null }
] as unknown as readonly Agent[]

describe('composer multi-agent routing and thread overrides', () => {
  it('collects all @-mentioned agents for pickerAgents while keeping first as primary recipient', () => {
    const mentioned = findMentionedAgents(
      '<mention>@Lead<mention> coordinate with <mention>@FE<mention>',
      AGENTS
    )
    expect(mentioned.map((a) => a.id)).toEqual(['a1', 'a2'])
    expect(mentioned[0]?.id).toBe('a1')
  })

  it('applies thread-scoped model and permission overrides on top of base agents', () => {
    const thread = {
      agentOverrides: {
        a1: { model: 'sonnet', permissionMode: 'full-access' },
        a2: { model: null, permissionMode: null }
      }
    } as unknown as Thread

    const resolvedLead = resolveThreadAgent(AGENTS[0]!, thread)
    expect(resolvedLead.model).toBe('sonnet')
    expect(resolvedLead.permissionMode).toBe('full-access')

    const resolvedFe = resolveThreadAgent(AGENTS[1]!, thread)
    expect(resolvedFe.model).toBeNull()
    expect(resolvedFe.permissionMode).toBeUndefined()

    const resolvedBe = resolveThreadAgent(AGENTS[2]!, thread)
    expect(resolvedBe).toBe(AGENTS[2])
  })
})
