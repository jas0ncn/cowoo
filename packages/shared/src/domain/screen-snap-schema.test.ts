import { describe, expect, it } from 'vitest'
import { SendMessageInputSchema } from './message-schema.js'
import {
  ScreenCaptureContextSchema,
  ScreenSnapScrollSampleSchema,
  ScreenSnapSettingsPatchSchema,
  ScreenSnapSettingsSchema
} from './screen-snap-schema.js'

const screenContext = {
  appName: 'Notes',
  mode: 'element',
  bounds: { width: 320, height: 180 },
  visibleText: 'Selected text'
}

describe('screen capture context', () => {
  it('supports a selected element without an image or question', () => {
    expect(
      SendMessageInputSchema.parse({ targetAgentId: 'agent', content: ' ', screenContext })
        .screenContext
    ).toEqual(screenContext)
  })

  it('limits visible text in bytes rather than characters', () => {
    expect(
      ScreenCaptureContextSchema.safeParse({ ...screenContext, visibleText: 'é'.repeat(2048) })
        .success
    ).toBe(true)
    expect(
      ScreenCaptureContextSchema.safeParse({ ...screenContext, visibleText: 'é'.repeat(2049) })
        .success
    ).toBe(false)
    expect(
      ScreenCaptureContextSchema.safeParse({ ...screenContext, bounds: { width: 0, height: 100 } })
        .success
    ).toBe(false)
    expect(
      ScreenCaptureContextSchema.safeParse({ ...screenContext, bounds: { width: 42, height: -1 } })
        .success
    ).toBe(false)
  })

  it('defaults guide flags only on full settings and accepts independent patches', () => {
    expect(ScreenSnapSettingsSchema.parse({})).toMatchObject({ introSeen: false, everUsed: false })
    for (const patch of [
      { introSeen: true },
      { everUsed: true },
      { introSeen: false, everUsed: false }
    ]) {
      expect(ScreenSnapSettingsPatchSchema.parse(patch)).toEqual(patch)
    }
  })

  it('preserves settings that are omitted from updates', () => {
    expect(ScreenSnapSettingsPatchSchema.parse({ lastTarget: null })).toEqual({ lastTarget: null })
  })
})

it('drops malformed or oversized scroll thumbnails without losing capture progress', () => {
  const progress = { frameCount: 2, screens: 2, stitchedHeightPx: 640 }
  const preview = { width: 448, height: 1280, jpeg: '/9j/AA==' }
  expect(ScreenSnapScrollSampleSchema.parse({ ...progress, preview }).preview).toEqual(preview)
  for (const patch of [
    { width: 449 },
    { height: 1281 },
    { jpeg: 'invalid' },
    { jpeg: '/9j/' + 'A'.repeat(131_072) }
  ]) {
    const sample = ScreenSnapScrollSampleSchema.parse({
      ...progress,
      preview: { ...preview, ...patch }
    })
    expect(sample).toMatchObject(progress)
    expect(sample.preview).toBeUndefined()
  }
})
