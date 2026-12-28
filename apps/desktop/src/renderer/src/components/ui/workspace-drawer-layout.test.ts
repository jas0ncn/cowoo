import { describe, expect, it } from 'vitest'
import {
  computeWorkspaceDrawerLayout,
  DEFAULT_WORKSPACE_DRAWER_WIDTH,
  MAX_WORKSPACE_DRAWER_WIDTH,
  MIN_PINNED_CONTENT_WIDTH,
  MIN_PINNED_SIDEBAR_WIDTH,
  MIN_WORKSPACE_DRAWER_WIDTH
} from './workspace-drawer-layout'

describe('computeWorkspaceDrawerLayout', () => {
  it('enforces shared default, min, max, floating, and pinned width bounds', () => {
    expect(DEFAULT_WORKSPACE_DRAWER_WIDTH).toBe(304)
    expect(MIN_WORKSPACE_DRAWER_WIDTH).toBe(240)
    expect(MAX_WORKSPACE_DRAWER_WIDTH).toBe(440)
    expect(MIN_PINNED_SIDEBAR_WIDTH).toBe(560)

    expect(computeWorkspaceDrawerLayout(null, false, 100)).toEqual({
      canPin: true,
      effectivePinned: false,
      effectiveWidth: 240
    })
    expect(computeWorkspaceDrawerLayout(900, true, 900)).toEqual({
      canPin: true,
      effectivePinned: true,
      effectiveWidth: 440
    })
    expect(computeWorkspaceDrawerLayout(760, true, 304)).toEqual({
      canPin: true,
      effectivePinned: true,
      effectiveWidth: 304
    })
    expect(computeWorkspaceDrawerLayout(560, true, 440)).toEqual({
      canPin: true,
      effectivePinned: true,
      effectiveWidth: 560 - MIN_PINNED_CONTENT_WIDTH
    })
    expect(computeWorkspaceDrawerLayout(320, true, 304)).toEqual({
      canPin: false,
      effectivePinned: false,
      effectiveWidth: 304
    })
    expect(computeWorkspaceDrawerLayout(280, true, 304)).toEqual({
      canPin: false,
      effectivePinned: false,
      effectiveWidth: 264
    })
  })
})
