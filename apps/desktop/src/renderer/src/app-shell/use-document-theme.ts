import type { ThemePreference } from '@cowoo/shared'
import { useEffect, useLayoutEffect, useState } from 'react'

export const ACCENT_COLORS = {
  blue: '#2b59ff',
  violet: 'oklch(0.49 0.21 300)',
  teal: 'oklch(0.47 0.085 183)',
  rose: 'oklch(0.50 0.18 8)'
}
export type AccentColor = keyof typeof ACCENT_COLORS
export const isMac = navigator.platform.startsWith('Mac')
const isWindows =
  window.cowooDesktop?.platform === 'win32' ||
  (!window.cowooDesktop && navigator.platform.startsWith('Win'))

function usePreference<T>(key: string, read: (stored: string | null) => T) {
  const [value, setValue] = useState(() => read(localStorage.getItem(key)))
  useEffect(() => {
    localStorage.setItem(key, String(value))
  }, [key, value])
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key) setValue(read(event.newValue))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key, read])
  return [value, setValue] as const
}

export function validFontSize(value: number) {
  return Number.isInteger(value) && value >= 10 && value <= 32
}

function useFontSize(key: string, fallback: number) {
  return usePreference(key, (stored) => (validFontSize(Number(stored)) ? Number(stored) : fallback))
}

export const CODE_THEMES = ['auto', 'githubLight', 'githubDark', 'oneDark'] as const
export type CodeTheme = (typeof CODE_THEMES)[number]

export function useDocumentTheme() {
  const [theme, setTheme] = usePreference<ThemePreference>('cowoo.theme', (v) =>
    v === 'dark' || v === 'light' ? v : 'system'
  )
  const [accent, setAccent] = usePreference<AccentColor>('cowoo.accent', (v) =>
    v && Object.hasOwn(ACCENT_COLORS, v) ? (v as AccentColor) : 'blue'
  )
  const [font, setFont] = usePreference('cowoo.fontFamily', (v) => {
    if (v !== null) return v
    const previous = localStorage.getItem('cowoo.font')
    if (previous === 'mono') return 'ui-monospace, Menlo, Consolas, monospace'
    if (previous === 'serif') return 'ui-serif, Georgia, serif'
    return ''
  })
  const [codeTheme, setCodeTheme] = usePreference(
    'cowoo.codeTheme',
    (stored) => CODE_THEMES.find((value) => value === stored) ?? 'auto'
  )
  const [codeFont, setCodeFont] = usePreference('cowoo.codeFontFamily', (v) => v ?? '')
  const [fontSize, setFontSize] = useFontSize('cowoo.fontSize', isWindows ? 16 : 14)
  const [contentSize, setContentSize] = useFontSize('cowoo.contentSize', isWindows ? 16 : 15)
  const [codeSize, setCodeSize] = useFontSize('cowoo.codeSize', isWindows ? 14 : 12)
  const [smoothing, setSmoothing] = usePreference('cowoo.fontSmoothing', (v) => v !== 'false')

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('mac-window', isMac)
    document.documentElement.dataset.codeTheme = codeTheme
    const style = document.documentElement.style
    const family = font.trim()
    style.setProperty(
      '--ui-font',
      family && CSS.supports('font-family', family) ? `${family}, var(--system-font)` : ''
    )
    const mono = codeFont.trim()
    style.setProperty(
      '--code-font',
      mono && CSS.supports('font-family', mono) ? `${mono}, var(--system-mono)` : ''
    )
    style.setProperty('--ui-type-scale', String(fontSize / 14))
    style.setProperty('--content-size', `${contentSize}px`)
    style.setProperty('--code-size', `${codeSize}px`)
    style.setProperty('--brand', ACCENT_COLORS[accent])
    style.setProperty('--font-smoothing', isMac && smoothing ? 'antialiased' : 'auto')
  }, [font, codeFont, codeTheme, fontSize, contentSize, codeSize, accent, smoothing])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () =>
      document.documentElement.classList.toggle(
        'dark',
        theme === 'dark' || (theme === 'system' && media.matches)
      )
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])

  return {
    theme,
    setTheme,
    font,
    setFont,
    codeTheme,
    setCodeTheme,
    codeFont,
    setCodeFont,
    fontSize,
    setFontSize,
    contentSize,
    setContentSize,
    codeSize,
    setCodeSize,
    smoothing,
    setSmoothing,
    accent,
    setAccent
  }
}

export type DocumentAppearance = ReturnType<typeof useDocumentTheme>
