import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearAntigravityQuotaCaches,
  fetchAntigravityQuota,
  isVersionAtLeast,
  parseAntigravityUsageStdout
} from './antigravity-quota-fetcher.js'

describe('antigravity-quota-fetcher', () => {
  beforeEach(() => {
    clearAntigravityQuotaCaches()
  })

  it('compares semver versions accurately', () => {
    expect(isVersionAtLeast('1.2.11', '1.1.11')).toBe(true)
    expect(isVersionAtLeast('1.1.11', '1.1.11')).toBe(true)
    expect(isVersionAtLeast('1.1.10', '1.1.11')).toBe(false)
    expect(isVersionAtLeast('agy 1.4.2', '1.1.11')).toBe(true)
  })

  it('parses /usage JSON envelope with noisy stdout prefix and derives constrained windows', () => {
    const envelope = {
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini',
              buckets: [
                {
                  id: 'gemini-5h',
                  name: '5h (remaining)',
                  window: '5h',
                  remaining_fraction: 0.72,
                  reset_time: '2026-12-04T19:00:00Z'
                },
                {
                  id: 'gemini-weekly',
                  name: 'Weekly',
                  window: 'weekly',
                  remaining_fraction: 0.4,
                  reset_time: '2026-12-09T00:00:00Z'
                }
              ]
            },
            {
              name: '3P',
              buckets: [
                {
                  id: '3p-5h',
                  name: '5h',
                  window: '5h',
                  remaining_fraction: 0.15,
                  reset_time: '2026-12-04T18:30:00Z'
                }
              ]
            }
          ]
        }
      }
    }

    const stdout = `[info] starting\n${JSON.stringify(envelope)}\n`
    const snapshot = parseAntigravityUsageStdout(stdout, 1234)

    expect(snapshot).not.toBeNull()
    expect(snapshot?.session).toEqual({
      usedPercent: 85,
      windowMinutes: 300,
      resetsAt: Date.parse('2026-12-04T18:30:00Z')
    })
    expect(snapshot?.weekly).toEqual({
      usedPercent: 60,
      windowMinutes: 10_080,
      resetsAt: Date.parse('2026-12-09T00:00:00Z')
    })
    expect(snapshot?.buckets).toHaveLength(3)
  })

  it('latches unsupported_cli_version when agy is older than 1.1.11', async () => {
    const execCli = vi.fn(async () => ({ stdout: '1.1.10', stderr: '' }))
    const first = await fetchAntigravityQuota({
      resolveExecutable: async () => '/usr/local/bin/agy',
      execCli,
      now: () => 5000
    })
    expect(first.errorCode).toBe('unsupported_cli_version')
    expect(execCli).toHaveBeenCalledTimes(1)

    const second = await fetchAntigravityQuota({
      resolveExecutable: async () => '/usr/local/bin/agy',
      execCli,
      now: () => 6000
    })
    expect(second.errorCode).toBe('unsupported_cli_version')
    expect(execCli).toHaveBeenCalledTimes(1)
  })

  it('latches missing_credentials when stderr indicates interactive sign-in', async () => {
    const execCli = vi.fn(async (_cmd: string, args: readonly string[]) => {
      if (args.includes('--version')) return { stdout: '1.2.11', stderr: '' }
      return { stdout: '', stderr: 'Please sign in via browser to continue' }
    })

    const snapshot = await fetchAntigravityQuota({
      resolveExecutable: async () => '/usr/local/bin/agy',
      execCli,
      now: () => 5000
    })
    expect(snapshot.status).toBe('error')
    expect(snapshot.errorCode).toBe('missing_credentials')
    expect(snapshot.retryAt).toBe(Number.MAX_SAFE_INTEGER)
  })
})
