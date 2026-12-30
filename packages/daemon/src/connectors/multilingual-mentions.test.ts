import { it, expect } from 'vitest'
import type { Agent } from '@cowoo/shared'
import type { NormalizedInboundMessage } from '@cowoo/connector'
import { resolveMentionedAgents } from './connector-inbound-mentions.js'
import { findLongestPrefixAgentMatch } from './weixin/weixin-mention-router.js'
it('keeps the longest alias and the unspaced message body', () => {
  const agents = ['产品', '产品经理'].map((name) => ({ id: name, name }) as Agent)
  const message = {
    mentions: [],
    rawText: '请@产品经理看下'
  } as unknown as NormalizedInboundMessage
  expect(
    resolveMentionedAgents({
      message,
      projectAgents: agents,
      allBots: [],
      lookupAgentById: () => null
    }).targetAgents
  ).toEqual([agents[1]])
  expect(findLongestPrefixAgentMatch('@产品经理看下', agents)).toEqual({
    agent: agents[1],
    body: '看下'
  })
})
