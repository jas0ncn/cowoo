import { describe, expect, it } from 'vitest'
import { formatStayAwakeDuration } from './stay-awake-format'

describe('formatStayAwakeDuration', () => {
  it('formats sub-minute, minute, exact hour, and hour+minute durations', () => {
    const start = 1_700_000_000_000
    expect(formatStayAwakeDuration(null, start)).toBe('<1m')
    expect(formatStayAwakeDuration(start, start + 30_000)).toBe('<1m')
    expect(formatStayAwakeDuration(start, start - 5_000)).toBe('<1m')
    expect(formatStayAwakeDuration(start, start + 60_000)).toBe('1m')
    expect(formatStayAwakeDuration(start, start + 14 * 60_000)).toBe('14m')
    expect(formatStayAwakeDuration(start, start + 60 * 60_000)).toBe('1h')
    expect(formatStayAwakeDuration(start, start + (60 + 24) * 60_000)).toBe('1h 24m')
  })
})
