import { describe, expect, it } from 'vitest'
import { dailyTimeToCron } from './follow-up-adapters.js'

describe('dailyTimeToCron', () => {
  it('maps HH:MM and falls back on bad input', () => {
    expect(dailyTimeToCron('16:30')).toBe('30 16 * * *')
    expect(dailyTimeToCron('09:00')).toBe('0 9 * * *')
    expect(dailyTimeToCron('25:00')).toBe('0 9 * * *')
  })
})
