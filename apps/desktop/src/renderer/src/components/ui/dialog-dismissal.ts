const dialogSelector = '[role="dialog"], [role="alertdialog"]'

export function canDismissOnEscape(
  event: Pick<KeyboardEvent, 'key' | 'defaultPrevented'>
): boolean {
  return (
    event.key === 'Escape' && !event.defaultPrevented && !document.querySelector(dialogSelector)
  )
}

export function requestTopDialogClose(): boolean {
  // Radix portals share a stacking level and append in opening order. Ignore hidden Activity trees.
  const dialogs = document.querySelectorAll(dialogSelector)
  const top = Array.from(dialogs).findLast((dialog) => dialog.checkVisibility())
  if (!top) return false

  // A blocked or exiting dialog still consumes the shortcut. Never retry on a lower layer.
  if (top.getAttribute('data-state') === 'open') {
    top.querySelector<HTMLButtonElement>(':scope > [data-slot="dialog-dismiss"]')?.click()
  }
  return true
}
