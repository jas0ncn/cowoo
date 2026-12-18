import { BrowserWindow } from 'electron'

export interface CloseTabKeyInput {
  readonly type: string
  readonly key: string
  readonly code: string
  readonly meta: boolean
  readonly control: boolean
  readonly alt: boolean
  readonly shift: boolean
  readonly isAutoRepeat?: boolean
}

export type CloseTabShortcutSource = 'menu' | 'before-input-event'

export interface CloseActiveTabPayload {
  readonly triggeredAt: number
}

const ASCII_PRINTABLE_CHAR = /^[\x20-\x7e]$/

export function isCloseTabShortcut(
  input: CloseTabKeyInput,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (input.type !== 'keyDown' || input.alt || input.shift) return false
  const primaryMatch =
    platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta
  if (!primaryMatch) return false
  if (input.key.toLowerCase() === 'w') return true
  // Fallback to physical KeyW only for IME/non-ASCII layouts so AZERTY/Dvorak shortcuts stay intact.
  return input.code === 'KeyW' && (input.key === 'Process' || !ASCII_PRINTABLE_CHAR.test(input.key))
}

export function createCloseTabShortcutDispatcher(
  dispatch: (triggeredAt: number) => void,
  options?: { readonly dedupeWindowMs?: number; readonly now?: () => number }
): (source: CloseTabShortcutSource) => void {
  const dedupeWindowMs = options?.dedupeWindowMs ?? 30
  const now = options?.now ?? (() => Date.now())
  let last: { source: CloseTabShortcutSource; at: number } | null = null

  return (source) => {
    const at = now()
    if (last && last.source !== source && at - last.at <= dedupeWindowMs) return
    last = { source, at }
    dispatch(at)
  }
}

export function attachCloseTabShortcutListener(
  webContents: Pick<Electron.WebContents, 'on'>,
  onTrigger: () => void,
  platform: NodeJS.Platform = process.platform
): void {
  webContents.on('before-input-event', (event, input) => {
    if (!isCloseTabShortcut(input, platform)) return
    event.preventDefault()
    if (!input.isAutoRepeat) onTrigger()
  })
}

export function createWindowCloseShortcut(getFocusedWindow: () => Electron.BrowserWindow | null) {
  const targets = new WeakSet<Electron.BrowserWindow>()
  // A menu echo can arrive after closing a panel has already moved focus back to the workspace.
  const dispatch = createCloseTabShortcutDispatcher((triggeredAt) => {
    const win = getFocusedWindow()
    if (!win || !targets.has(win) || win.isDestroyed()) return
    const payload: CloseActiveTabPayload = { triggeredAt }
    win.webContents.send('cowoo:close-active-tab', payload)
  })
  function onInput(win: Electron.BrowserWindow | null) {
    if (win && win === getFocusedWindow()) dispatch('before-input-event')
  }
  return {
    attach(win: Electron.BrowserWindow) {
      targets.add(win)
      attachCloseTabShortcutListener(win.webContents, () => onInput(win))
    },
    onMenu: () => dispatch('menu'),
    onInput
  }
}

export const windowCloseShortcut = createWindowCloseShortcut(() => BrowserWindow.getFocusedWindow())
