import { DEFAULT_LOCALE, LOCALES } from './config.ts'
import en from './locales/en.json'

export type MessageKey = keyof typeof en
export type Messages = Record<string, string>
type Vars = Record<string, string | number>

// Eager glob: a locale file that is not translated yet falls back to English instead of failing.
const modules = import.meta.glob<{ default: Messages }>('./locales/*.json', { eager: true })

const catalogs = new Map<string, Messages>()
for (const [file, module] of Object.entries(modules)) {
  const code = file.replace('./locales/', '').replace('.json', '')
  catalogs.set(code, module.default)
}

function interpolate(template: string, vars?: Vars): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match
  )
}

export function useTranslations(locale: string) {
  const catalog = catalogs.get(locale) ?? catalogs.get(DEFAULT_LOCALE) ?? en
  return (key: MessageKey, vars?: Vars): string => interpolate(catalog[key] ?? en[key], vars)
}

export type Translate = ReturnType<typeof useTranslations>

export const LANGUAGE_COUNT = LOCALES.length

/** Number of user-perceived characters, so a typing animation reveals one per step in any script. */
export function graphemeCount(text: string, locale: string): number {
  return [...new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(text)].length
}
