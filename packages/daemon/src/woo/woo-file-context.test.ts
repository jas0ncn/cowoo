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
    const text = await buildWooSystemContext({ readIdentity }, audience, 0)
    expect(text).not.toContain('cowoo profile')
    if (!['woo-patrol', 'woo-report'].includes(audience)) expect(text).not.toContain('cowoo ')
  }
  expect(readIdentity).not.toHaveBeenCalled()
  expect(await buildWooSystemContext({ readIdentity }, 'woo-owner', 0)).toContain('First role')
  expect(await buildWooSystemContext({ readIdentity }, 'woo-owner', 1)).toContain('Updated role')
})

it.each(['owner', 'report', 'patrol'] as const)(
  'only recommends work operations enabled for %s',
  async (role) => {
    const text = await buildWooSystemContext({ readIdentity: async () => '' }, `woo-${role}`, 0)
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

it('resolves the local calendar day and disambiguates both sides of a daylight saving fold', () => {
  const zone = 'America/New_York'
  expect(localTimeReference(Date.parse('2026-11-01T05:30Z'), zone)).toContain('01:30 GMT-04:00')
  expect(localTimeReference(Date.parse('2026-11-01T06:30Z'), zone)).toContain('01:30 GMT-05:00')
  expect(localTimeReference(Date.parse('2026-12-31T20:00Z'), 'Asia/Shanghai')).toContain(
    'January 1, 2027'
  )
})
