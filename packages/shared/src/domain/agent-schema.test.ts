import { it, expect } from 'vitest'
import { AgentNameSchema, normalizeAgentNameKey } from './agent-schema.js'
import { messageAgentMentions } from './structured-agent-mention.js'
it('normalizes multilingual names and measures code points', () => {
  for (const name of [
    '产品经理',
    'テスト',
    '기획',
    'ผู้จัดการ',
    'Разработчик',
    'Diseño',
    '前端-React 01_QA',
    '𠮷'.repeat(40)
  ])
    expect(AgentNameSchema.parse(name)).toBe(name)
  expect(AgentNameSchema.parse(' Cafe\u0301 ')).toBe('Café')
  expect(normalizeAgentNameKey('CAFE\u0301')).toBe('café')
  for (const name of [
    ' ',
    '\u0301a',
    'a \u0301',
    'a'.repeat(41),
    ...Array.from('@<>/\\[]\x60\n\t\u00a0\u200b😀').map((c) => 'a' + c)
  ])
    expect(AgentNameSchema.safeParse(name).success).toBe(false)
})
it('routes the longest prose mention while preserving source offsets', () => {
  const roster = ['产品', '产品经理', '前端开发', 'PM', 'Разраб', 'Café', 'example']
  const body =
    '请@产品经理帮忙，@前端开发、@PM看下 @Cafe\u0301! @PMO @Разработчик alice@example.com @@PM \x60@PM\x60'
  expect(
    messageAgentMentions(body, roster).map((m) => body.slice(m.index, m.index + m.length))
  ).toEqual(['@产品经理', '@前端开发', '@PM', '@Cafe\u0301'])
})
