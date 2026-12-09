// Interface wording inside the mockups comes straight from the desktop app's own catalogs, so the
// site can never drift from the product: if the app renames or removes a string, the build fails.
import { DEFAULT_LOCALE } from './config.ts'

type Catalog = Record<string, unknown>
type Vars = Record<string, string | number>

const modules = import.meta.glob<Catalog>('../../../desktop/src/shared/i18n/locales/*.json', {
  eager: true,
  import: 'default'
})

const catalogs = new Map<string, Catalog>()
for (const [file, catalog] of Object.entries(modules)) {
  catalogs.set(file.split('/').pop()!.replace('.json', ''), catalog)
}

function lookup(catalog: Catalog | undefined, key: string): string | undefined {
  let node: unknown = catalog
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined
    node = (node as Catalog)[part]
  }
  return typeof node === 'string' ? node : undefined
}

function resolve(locale: string, key: string, count?: number): string | undefined {
  const keys =
    count === undefined
      ? [key]
      : [`${key}_${new Intl.PluralRules(locale).select(count)}`, `${key}_other`, key]
  for (const code of [locale, DEFAULT_LOCALE]) {
    for (const candidate of keys) {
      const value = lookup(catalogs.get(code), candidate)
      if (value !== undefined) return value
    }
  }
  return undefined
}

/** Returns one desktop-app interface string, e.g. appString('en', 'diff.groupByAgent'). */
export function appString(locale: string, key: string, vars: Vars = {}): string {
  const template = resolve(locale, key, typeof vars.count === 'number' ? vars.count : undefined)
  if (template === undefined) {
    throw new Error(`The desktop app has no interface string "${key}". Update the website mockup.`)
  }
  return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match
  )
}

export function useAppStrings(locale: string) {
  return (key: string, vars?: Vars): string => appString(locale, key, vars)
}

export type AppStrings = ReturnType<typeof useAppStrings>
