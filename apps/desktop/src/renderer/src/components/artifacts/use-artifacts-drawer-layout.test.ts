import { expect, it, vi } from 'vitest'
import { computeArtifactsDrawerLayout } from './use-artifacts-drawer-layout'

vi.mock('@/state/ui-shell-store', () => ({ useUiShellStore: vi.fn() }))

it('shares the preferred width and reserves at least 280px beside a pinned drawer', () => {
  expect(computeArtifactsDrawerLayout(760, 348)).toEqual({ width: 348, canPin: true })
  expect(computeArtifactsDrawerLayout(760, 380)).toEqual({ width: 380, canPin: true })
  expect(computeArtifactsDrawerLayout(560, 440)).toEqual({ width: 280, canPin: true })
  expect(computeArtifactsDrawerLayout(320, 348)).toEqual({ width: 304, canPin: false })
  expect(computeArtifactsDrawerLayout(null, 100)).toEqual({ width: 260, canPin: true })
  expect(computeArtifactsDrawerLayout(900, 900)).toEqual({ width: 440, canPin: true })
})
