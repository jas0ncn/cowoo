import { messageAgentMentions, structuredAgentMentions } from '@cowoo/shared'
import { containsAgentMention } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import {
  detectActiveMentionQuery,
  findMentionedAgents,
  insertMentionToken,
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

  it('finds structured @Agent anywhere in message regardless of case', () => {
    expect(findMentionedAgents('can you @fe review this?', AGENTS)).toEqual([AGENTS[1]])
    expect(findMentionedAgents('can you <mention>@fe<mention> review this?', AGENTS)).toEqual([
      AGENTS[1]
    ])
    expect(findMentionedAgents('`<mention>@FE<mention>`', AGENTS)).toEqual([])
    expect(
      findMentionedAgents(
        '<mention>@BE<mention> <mention>@fe<mention> <mention>@BE<mention>',
        AGENTS
      )
    ).toEqual([AGENTS[2], AGENTS[1]])
  })

  it('prefers the full multiword name over an agent sharing its first word', () => {
    const agents = [
      { ...AGENTS[0]!, name: 'Skill' },
      { ...AGENTS[1]!, name: 'Skill Expert' }
    ]
    expect(detectActiveMentionQuery('@Skill Ex', 9, agents)?.query).toBe('Skill Ex')
    for (const roster of [agents, agents.toReversed()]) {
      expect(
        findMentionedAgents('ask <mention>@skill expert<mention>, please', roster)[0]?.id
      ).toBe(agents[1]!.id)
      expect(findMentionedAgents('<mention>@Skill<mention> please check', roster)[0]?.id).toBe(
        agents[0]!.id
      )
      const picked = insertAgentMention('@sk', 'Skill', { start: 0, end: 3 })
      expect(picked.nextText).toBe('<mention>@Skill</mention> ')
      expect(findMentionedAgents(`${picked.nextText}Expert mode`, roster)[0]?.id).toBe(
        agents[0]!.id
      )
    }
    expect(detectActiveMentionQuery('@Skill Expert ', 14, agents)).toEqual({
      start: 0,
      end: 14,
      query: 'Skill Expert'
    })
    expect(containsAgentMention('ask @C++ Hero for help', 'C++ Hero')).toBe(true)
    expect(containsAgentMention('email a@C++ Hero.com', 'C++ Hero')).toBe(false)
  })

  it('inserts @AgentName cleanly replacing active query', () => {
    expect(insertAgentMention('hello @f', 'FE', { start: 6, end: 8 })).toEqual({
      nextText: 'hello <mention>@FE</mention> ',
      nextCaret: 29
    })
    expect(insertAgentMention('hello @f world', 'FE', { start: 6, end: 8 })).toEqual({
      nextText: 'hello <mention>@FE</mention> world',
      nextCaret: 28
    })
  })
})

it('prefers the stored recipient in the latest human message or queued send', () => {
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
    lastAddressedAgent(
      AGENTS,
      [message],
      [{ ...message, createdAt: 4, targetAgentId: '3', content: '@BE next' }]
    )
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
  expect(stripLeadingAgentMentions('<mention>@FE<mention> ', AGENTS)).toBe('')
  expect(stripLeadingAgentMentions('<mention>@FE<mention> <mention>@BE<mention> ', AGENTS)).toBe('')
  expect(stripLeadingAgentMentions('@FEr review', AGENTS)).toBe('@FEr review')
  expect(stripLeadingAgentMentions('<mention>@FE<mention> review this', AGENTS)).toBe('review this')
  expect(
    stripLeadingAgentMentions(
      '  <mention>@cowoo<mention>   <mention>@fe<mention>  take a look',
      AGENTS
    )
  ).toBe('take a look')
  expect(stripLeadingAgentMentions('ship it @FE', AGENTS)).toBe('ship it @FE')
})

it('keeps a complete multiword name selectable after typing a space', () => {
  const roster = [
    { ...AGENTS[0]!, name: 'Skill Module Expert' },
    { ...AGENTS[1]!, name: 'ADK-Runtime' }
  ]
  const prefix = 'Testing\n@Skill Module Expert '
  const draft = `${prefix}\n<mention>@ADK-Runtime<mention> say hi too.`
  const range = detectActiveMentionQuery(draft, prefix.length, roster)!
  expect(range.query).toBe('Skill Module Expert')
  expect(findMentionedAgents(draft, roster)).toEqual(roster)

  const { nextText } = insertAgentMention(draft, 'Skill Module Expert', range)
  expect(findMentionedAgents(nextText, roster)).toEqual(roster)
  expect(detectActiveMentionQuery('@Skill ', '@Skill '.length, roster)).toBeNull()
})

it('preserves workspace references when inserting them from the mention picker', () => {
  expect(insertMentionToken('@demo', '@[file:demo.ts]', { start: 0, end: 5 }).nextText).toBe(
    '@[file:demo.ts] '
  )
})

it('routes messages by plain and structured mentions in body order', () => {
  const names = ['Skill Module Expert', 'ADK-Runtime', 'Lead']
  const draft =
    'Ask @Lead for context.\n```\n@Lead\n```\n  @Skill Module Expert say hi.\n<mention>@ADK-Runtime<mention> say hi too.'
  expect(messageAgentMentions(draft, names).map(({ name }) => name)).toEqual([
    'Lead',
    'Skill Module Expert',
    'ADK-Runtime'
  ])
  expect(structuredAgentMentions(draft).map(({ name }) => name)).toEqual(['ADK-Runtime'])
  expect(messageAgentMentions('@ADK-Runtime say hi.', names).map(({ name }) => name)).toEqual([
    'ADK-Runtime'
  ])
})

it('opens in CJK prose but excludes chained at signs and email addresses', () => {
  for (const text of ['请@产品', '麻烦，@前端']) {
    const range = detectActiveMentionQuery(text, text.length)!
    expect(range.start).toBe(text.indexOf('@'))
    expect(insertMentionToken(text, '@PM', range).nextText).toBe(
      text.startsWith('请') ? '请 @PM ' : '麻烦，@PM '
    )
  }
  for (const text of ['foo@bar', '@@FE'])
    expect(detectActiveMentionQuery(text, text.length)).toBeNull()
})
