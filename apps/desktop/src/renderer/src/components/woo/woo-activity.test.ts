import { expect, it } from 'vitest'
import { wooActivity } from './woo-activity'

const tool = {
  kind: 'tool',
  toolCallId: 'call',
  name: 'mcp__cowoo__cowoo',
  startedAt: 1,
  status: 'running',
  input: { args: ['reminder', 'update', '--stdin'], stdin: 'private note' }
} as const

it('summarizes active Woo operations without disclosing arguments or reporting success', () => {
  expect(wooActivity([])).toBe('workspace.thinking')
  expect(wooActivity([tool])).toBe('wooExperience.scheduling')
  expect(wooActivity([tool, { ...tool, input: { args: ['work', 'overview'] } }])).toBe(
    'wooExperience.projects'
  )
  expect(wooActivity([{ ...tool, status: 'error' }])).toBe('wooExperience.reply')
  expect(wooActivity([{ ...tool, name: 'unknown' }])).toBe('wooExperience.working')
  expect(
    wooActivity([{ ...tool, name: 'Bash', input: { command: 'cowoo profile update --stdin' } }])
  ).toBe('wooExperience.saving')
})
