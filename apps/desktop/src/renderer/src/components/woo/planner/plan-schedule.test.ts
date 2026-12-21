import { expect, it } from 'vitest'
import { initialPlanSchedule } from './plan-schedule'

it('suggests the next local Monday morning without scheduling in the past', () => {
  const monday = new Date(2026, 11, 28, 9)
  for (const now of [new Date(2026, 11, 27, 23), new Date(2026, 11, 28, 8, 59)]) {
    expect(initialPlanSchedule('briefing', now)).toEqual({ at: monday.getTime(), repeat: 'weekly' })
  }
  expect(initialPlanSchedule('briefing', monday).at).toBe(new Date(2027, 0, 4, 9).getTime())
})
it('keeps the morning reminder local and one-off across a year boundary', () => {
  expect(initialPlanSchedule('reminder', new Date(2026, 11, 31, 23, 59))).toEqual({
    at: new Date(2027, 0, 1, 9).getTime(),
    repeat: 'once'
  })
})
