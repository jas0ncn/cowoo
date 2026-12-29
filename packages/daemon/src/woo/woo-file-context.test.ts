import { WOO_OPERATIONS } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { canUseWooAction } from './woo-access.js'
import { buildWooSystemContext } from './woo-file-context.js'
import { localTimeReference } from './woo-owner-prompt.js'

it('reads the editable identity only for a verified owner and refreshes it between turns', async () => {
  const readIdentity = vi
    .fn()
    .mockResolvedValueOnce('First role')
    .mockResolvedValueOnce('Updated role')
  for (const audience of [
    'external-collaborator',
    'unknown-external',
    'woo-briefing',
    'woo-patrol',
    'woo-report'
  ] as const) {
    const text = await buildWooSystemContext({ readIdentity }, audience)
    expect(text).not.toContain('cowoo profile')
    if (!['woo-patrol', 'woo-report'].includes(audience)) expect(text).not.toContain('cowoo ')
  }
  expect(readIdentity).not.toHaveBeenCalled()
  const firstOwnerContext = await buildWooSystemContext({ readIdentity }, 'woo-owner')
  expect(firstOwnerContext).toContain('First role')
  expect(firstOwnerContext).toContain('address the user by that name when it fits naturally')
  expect(await buildWooSystemContext({ readIdentity }, 'woo-owner')).toContain('Updated role')
})

it.each(['owner', 'report', 'patrol'] as const)(
  'only recommends work operations enabled for %s',
  async (role) => {
    const text = await buildWooSystemContext({ readIdentity: async () => '' }, `woo-${role}`)
    const commands = Array.from(text.matchAll(/`cowoo ([a-z-]+ [a-z-]+)/g), (m) => m[1]!)
    expect(commands.length).toBeGreaterThan(0)
    for (const command of commands) {
      if (command === 'woo list' || command.startsWith('profile ') || command.startsWith('memory '))
        continue
      const op = WOO_OPERATIONS.find((o) => o.command === command)
      expect(op, command).toBeDefined()
      expect(canUseWooAction(role, op!.name), command).toBe(true)
    }
  }
)

it('tells the owner turn about the configured daily review and keeps it out of other audiences', async () => {
  const memoryStore = { readIdentity: async () => '' }
  const enabled = await buildWooSystemContext(memoryStore, 'woo-owner', {
    engine: 'claude',
    dailyReviewEnabled: true,
    dailyReviewTime: '09:00'
  })
  expect(enabled).toContain('daily review (patrol) is enabled for 09:00 local time')
  expect(enabled).toContain('`cowoo patrol status`')
  const disabled = await buildWooSystemContext(memoryStore, 'woo-owner', {
    engine: 'claude',
    dailyReviewEnabled: false,
    dailyReviewTime: '09:00'
  })
  expect(disabled).toContain('daily review (patrol) is disabled')
  const patrol = await buildWooSystemContext(memoryStore, 'woo-patrol', {
    engine: 'claude',
    dailyReviewEnabled: true,
    dailyReviewTime: '09:00'
  })
  expect(patrol).not.toContain('daily review (patrol) is enabled')
})

it('resolves the local calendar day and disambiguates both sides of a daylight saving fold', () => {
  const zone = 'America/New_York'
  expect(localTimeReference(Date.parse('2026-11-01T05:30Z'), zone)).toContain('01:30 GMT-04:00')
  expect(localTimeReference(Date.parse('2026-11-01T06:30Z'), zone)).toContain('01:30 GMT-05:00')
  expect(localTimeReference(Date.parse('2026-12-31T20:00Z'), 'Asia/Shanghai')).toContain(
    'January 1, 2027'
  )
})
