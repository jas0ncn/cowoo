export const BLOCKING_DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]'

export interface StartupReleaseNotesGateInput {
  readonly ready: boolean
  readonly windowActive: boolean
  readonly blocked: boolean
  readonly userInteracted: boolean
  readonly hasPendingReleaseNotes: boolean
}

export function hasBlockingDialog(root: ParentNode = document): boolean {
  return Array.from(root.querySelectorAll(BLOCKING_DIALOG_SELECTOR)).some((dialog) =>
    'checkVisibility' in dialog ? dialog.checkVisibility() : true
  )
}

export function canShowStartupReleaseNotes(input: StartupReleaseNotesGateInput): boolean {
  return (
    input.ready &&
    input.windowActive &&
    !input.blocked &&
    !input.userInteracted &&
    input.hasPendingReleaseNotes
  )
}
