const acceleratorKeys: Record<string, string> = {
  Space: 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Enter: 'Enter',
  Tab: 'Tab',
  Minus: '-',
  Equal: '=',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'"
}

type ShortcutInput = {
  code: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
}

export function recordedAccelerator(event: ShortcutInput): string | null {
  const key =
    acceleratorKeys[event.code] ??
    (/^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-9]|2[0-4]))$/.test(event.code)
      ? event.code.replace(/^(Key|Digit)/, '')
      : undefined)
  const modifiers = [
    event.metaKey && 'Command',
    event.ctrlKey && 'Control',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift'
  ].filter(Boolean)
  return key && modifiers.length ? [...modifiers, key].join('+') : null
}

const modifierKeys = new Set(['Command', 'Control', 'Alt', 'Shift'])
const keys = new Set(Object.values(acceleratorKeys))

export function isScreenSnapAccelerator(shortcut: string) {
  const parts = shortcut.split('+')
  const key = parts.pop()
  return (
    !!key &&
    (keys.has(key) || /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4]))$/.test(key)) &&
    parts.length > 0 &&
    new Set(parts).size === parts.length &&
    parts.every((part) => modifierKeys.has(part))
  )
}
