import { containsAgentMention } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import {
  detectActiveMentionQuery,
  findMentionedAgents,
  lastAddressedAgent,
  insertAgentMention,
  stripLeadingAgentMentions
} from './composer-mention-parser'

const AGENTS = [
  { id: '1', name: 'Cowoo' },
  { id: '2', name: 'FE' },
  { id: '3', name: 'BE' }
] as unknown as Parameters<typeof findMentionedAgents>[1]

describe('composer-mention-parser', () => {
  it('detects @query at start or mid-sentence', () => {
    expect(detectActiveMentionQuery('@f', 2)).toEqual({ start: 0, end: 2, query: 'f' })
    expect(detectActiveMentionQuery('please @BE check api', 10)).toEqual({
      start: 7,
      end: 10,
      query: 'BE'
    })
    expect(detectActiveMentionQuery('foo@bar', 7)).toBeNull()
  })

  it('finds @Agent anywhere in message regardless of case', () => {
    expect(findMentionedAgents('can you @fe review this?', AGENTS)).toEqual([AGENTS[1]])
    expect(findMentionedAgents('/learn @Cowoo check git', AGENTS)).toEqual([AGENTS[0]])
    expect(findMentionedAgents('no mentions here', AGENTS)).toEqual([])
    expect(findMentionedAgents('@BE ask @fe and @be, then @Cowoo', AGENTS)).toEqual([
      AGENTS[2],
      AGENTS[1],
      AGENTS[0]
    ])
  })

  it('prefers the full multiword name over an agent sharing its first word', () => {
    const agents = [
      { ...AGENTS[0]!, name: 'Skill' },
      { ...AGENTS[1]!, name: 'Skill Expert' }
    ]
    expect(detectActiveMentionQuery('@Skill Ex', 9, agents)?.query).toBe('Skill Ex')
    for (const roster of [agents, agents.toReversed()]) {
      expect(findMentionedAgents('ask @skill expert, please', roster)[0]?.id).toBe(agents[1]!.id)
      expect(findMentionedAgents('@Skill please check', roster)[0]?.id).toBe(agents[0]!.id)
      const picked = insertAgentMention('@sk', 'Skill', { start: 0, end: 3 }, roster)
      expect(picked.nextText).toBe('@Skill, ')
      expect(findMentionedAgents(`${picked.nextText}Expert mode`, roster)[0]?.id).toBe(
        agents[0]!.id
      )
    }
    expect(detectActiveMentionQuery('@Skill Expert ', 14, agents)).toBeNull()
    expect(containsAgentMention('ask @C++ Hero for help', 'C++ Hero')).toBe(true)
    expect(containsAgentMention('email a@C++ Hero.com', 'C++ Hero')).toBe(false)
  })

  it('inserts @AgentName cleanly replacing active query', () => {
    expect(insertAgentMention('hello @f', 'FE', { start: 6, end: 8 })).toEqual({
      nextText: 'hello @FE ',
      nextCaret: 10
    })
    expect(insertAgentMention('hello @f world', 'FE', { start: 6, end: 8 })).toEqual({
      nextText: 'hello @FE world',
      nextCaret: 9
    })
  })
})

it('prefers the last targeted mention in the latest human message or queued send', () => {
  const message = {
    senderType: 'user' as const,
    targetAgentId: '2',
    createdAt: 3,
    content: '@BE @FE review'
  }
  expect(lastAddressedAgent(AGENTS, [], [])).toBeUndefined()
  expect(
    lastAddressedAgent(AGENTS, [message, { ...message, senderType: 'agent', content: '@BE' }], [])
  ).toBe(AGENTS[1])
  expect(
    lastAddressedAgent(AGENTS, [message], [{ ...message, createdAt: 4, content: '@BE next' }])
  ).toBe(AGENTS[2])
  expect(lastAddressedAgent(AGENTS, [{ ...message, content: '@FormerName review' }], [])).toBe(
    AGENTS[1]
  )
})

it('follows dispatched handoffs until a later explicit mention', () => {
  const handoff = { toAgentId: '3', status: 'dispatched' as const, createdAt: 2, dispatchedAt: 5 }
  const message = {
    senderType: 'user' as const,
    targetAgentId: '2',
    content: '@FE investigate',
    createdAt: 4
  }
  expect(lastAddressedAgent(AGENTS, [message], [], [handoff])).toBe(AGENTS[2])
  expect(lastAddressedAgent(AGENTS, [{ ...message, createdAt: 6 }], [], [handoff])).toBe(AGENTS[1])
  expect(lastAddressedAgent(AGENTS, [], [{ ...message, createdAt: 6 }], [handoff])).toBe(AGENTS[1])
  expect(
    lastAddressedAgent(AGENTS, [message], [], [{ ...handoff, status: 'pending_confirm' }])
  ).toBe(AGENTS[1])
  expect(
    lastAddressedAgent(
      AGENTS,
      [message],
      [],
      [handoff, { ...handoff, toAgentId: '1', dispatchedAt: 7 }]
    )
  ).toBe(AGENTS[0])
})

it('strips leading recipient mentions to reveal actual message body', () => {
  expect(stripLeadingAgentMentions('@FE ', AGENTS)).toBe('')
  expect(stripLeadingAgentMentions('@FE, @BE ', AGENTS)).toBe('')
  expect(stripLeadingAgentMentions('@FEr review', AGENTS)).toBe('@FEr review')
  expect(stripLeadingAgentMentions('@FE review this', AGENTS)).toBe('review this')
  expect(stripLeadingAgentMentions('  @cowoo   @fe  take a look', AGENTS)).toBe('take a look')
  expect(stripLeadingAgentMentions('ship it @FE', AGENTS)).toBe('ship it @FE')
})
