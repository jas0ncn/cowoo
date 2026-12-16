import { expect, it } from 'vitest'
import type { ScreenCaptureContext } from '@cowoo/shared'
import { screenSnapSelectionLabel } from './screen-snap-selection-label'

const context: ScreenCaptureContext = {
  appName: 'Browser',
  mode: 'element',
  elementRole: 'AXStaticText',
  windowTitle: 'Window title from macOS',
  bounds: { width: 120, height: 80 }
}

it('shows only the app name when the target has no readable summary', () => {
  expect(screenSnapSelectionLabel(context)).toBe('Browser')
  const window: ScreenCaptureContext = { ...context, mode: 'window' }
  expect(screenSnapSelectionLabel(window)).toBe('Browser')
})

it('uses a readable summary alongside the app name', () => {
  expect(screenSnapSelectionLabel({ ...context, elementLabel: 'Selected text' })).toBe(
    'Browser · Selected text'
  )
})
