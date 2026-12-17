const modifiers: Record<string, string> = { Command: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧' }

export function formatScreenSnapShortcut(
  shortcut: string,
  platform = window.cowooDesktop?.platform
) {
  if (platform !== 'darwin') return shortcut
  const parts = shortcut.split('+')
  const key = parts.pop()!
  if (!parts.length || parts.some((part) => !Object.hasOwn(modifiers, part))) return shortcut
  return parts.map((part) => modifiers[part]).join('') + (key.length > 1 ? ' ' : '') + key
}
