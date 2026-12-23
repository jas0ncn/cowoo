import { expect, it } from 'vitest'
import {
  canShowStartupReleaseNotes,
  hasBlockingDialog,
  type StartupReleaseNotesGateInput
} from './release-notes-startup-gate'

function dialogRoot(visible: boolean): ParentNode {
  return {
    querySelectorAll: () => [{ checkVisibility: () => visible }]
  } as unknown as ParentNode
}

it('shows only at a ready, active, unobstructed first interaction window', () => {
  const eligible: StartupReleaseNotesGateInput = {
    ready: true,
    windowActive: true,
    blocked: false,
    userInteracted: false,
    hasPendingReleaseNotes: true
  }
  expect(canShowStartupReleaseNotes(eligible)).toBe(true)
  for (const key of Object.keys(eligible) as Array<keyof StartupReleaseNotesGateInput>) {
    expect(canShowStartupReleaseNotes({ ...eligible, [key]: !eligible[key] })).toBe(false)
  }
})

it('detects visible modal dialogs and ignores hidden ones', () => {
  expect(hasBlockingDialog(dialogRoot(true))).toBe(true)
  expect(hasBlockingDialog(dialogRoot(false))).toBe(false)
})
