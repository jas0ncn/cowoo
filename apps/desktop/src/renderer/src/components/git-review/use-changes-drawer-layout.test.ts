import { describe, expect, it } from 'vitest'
import {
  computeChangesDrawerLayout,
  MIN_DIFF_PANE_WIDTH,
  MIN_PINNED_SIDEBAR_WIDTH
} from './use-changes-drawer-layout'

describe('computeChangesDrawerLayout', () => {
  it('falls back from pinned to floating on narrow sidebars and restores pinning when widened', () => {
    const narrowInit = computeChangesDrawerLayout(360, true, 304)
    expect(narrowInit.canPin).toBe(false)
    expect(narrowInit.effectivePinned).toBe(false)
    expect(narrowInit.effectiveWidth).toBe(304)

    const wide = computeChangesDrawerLayout(760, true, 304)
    expect(wide.canPin).toBe(true)
    expect(wide.effectivePinned).toBe(true)
    expect(wide.effectiveWidth).toBe(304)
    expect(760 - wide.effectiveWidth).toBeGreaterThanOrEqual(MIN_DIFF_PANE_WIDTH)

    const narrowed = computeChangesDrawerLayout(MIN_PINNED_SIDEBAR_WIDTH - 1, true, 304)
    expect(narrowed.canPin).toBe(false)
    expect(narrowed.effectivePinned).toBe(false)

    const restored = computeChangesDrawerLayout(MIN_PINNED_SIDEBAR_WIDTH, true, 304)
    expect(restored.canPin).toBe(true)
    expect(restored.effectivePinned).toBe(true)
    expect(restored.effectiveWidth).toBe(280)
    expect(MIN_PINNED_SIDEBAR_WIDTH - restored.effectiveWidth).toBeGreaterThanOrEqual(
      MIN_DIFF_PANE_WIDTH
    )
  })
})
