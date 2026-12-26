import { describe, expect, it } from 'vitest'
import { createPatrolSettingsReader, dailyTimeToCron } from './follow-up-adapters.js'

describe('dailyTimeToCron', () => {
  it('maps HH:MM and falls back on bad input', () => {
    expect(dailyTimeToCron('16:30')).toBe('30 16 * * *')
    expect(dailyTimeToCron('09:00')).toBe('0 9 * * *')
    expect(dailyTimeToCron('25:00')).toBe('0 9 * * *')
  })
})

describe('createPatrolSettingsReader', () => {
  it('disables patrols until a Woo engine is configured', async () => {
    let settings = {
      engine: null as 'claude' | null,
      dailyReviewEnabled: true,
      dailyReviewTime: '09:00'
    }
    const read = createPatrolSettingsReader({ get: () => settings as never })

    expect((await read()).enabled).toBe(false)

    settings = { ...settings, engine: 'claude' }
    expect((await read()).enabled).toBe(true)
  })
})
