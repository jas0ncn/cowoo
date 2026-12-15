import { describe, expect, it } from 'vitest'
import {
  AVATAR_COLOR_KEYS,
  AVATAR_SHAPES,
  CreateProjectAgentInputSchema,
  readAvatarAppearance,
  UpdateAgentInputSchema
} from './agent-schema.js'

describe('agent avatars', () => {
  it.each(AVATAR_SHAPES)('round-trips %s on creation and update', (shape) => {
    const avatar = { shape, tone: AVATAR_COLOR_KEYS.length - 1 }
    const created = CreateProjectAgentInputSchema.parse({ name: 'FE', engine: 'claude', avatar })
    expect(created.avatar).toEqual(avatar)
    expect(readAvatarAppearance(UpdateAgentInputSchema.parse({ avatar }).avatar, 'fe')).toEqual(
      avatar
    )
  })

  it('preserves a legacy tone and resolves missing fields consistently', () => {
    const fallback = readAvatarAppearance(undefined, 'fe')
    expect(readAvatarAppearance('FE', 'fe')).toEqual(fallback)
    expect(readAvatarAppearance({ text: 'FE', tone: 0, image: 'legacy' }, 'fe')).toEqual({
      shape: fallback.shape,
      tone: 0
    })
  })

  it.each([
    'FE',
    { text: 'FE' },
    { shape: 'other', tone: 0 },
    { shape: 'cube', tone: -1 },
    { shape: 'cube', tone: AVATAR_COLOR_KEYS.length },
    { shape: 'cube', tone: 1, image: 'legacy' }
  ])('rejects invalid or obsolete writes %j', (avatar) => {
    expect(UpdateAgentInputSchema.safeParse({ avatar }).success).toBe(false)
  })
})
