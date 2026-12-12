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

export function createMainWindowCloseTabTrigger(
  getMainWindow: () => Electron.BrowserWindow | null,
  getFocusedWindow: () => Electron.BrowserWindow | null
): {
  readonly onMenuCloseActiveTab: () => void
  readonly onInputCloseActiveTab: () => void
} {
  const dispatch = createCloseTabShortcutDispatcher((triggeredAt) => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      const payload: CloseActiveTabPayload = { triggeredAt }
      win.webContents.send('cowoo:close-active-tab', payload)
    }
  })
  return {
    onMenuCloseActiveTab: () => {
      const win = getMainWindow()
      const focused = getFocusedWindow()
      if (focused && focused === win && !focused.isDestroyed()) dispatch('menu')
    },
    onInputCloseActiveTab: () => dispatch('before-input-event')
  }
}
