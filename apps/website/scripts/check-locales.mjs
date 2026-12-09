// Fails when a locale catalog drifts from en.json: missing or extra keys, changed
// {placeholders}, or changed inline HTML. English is the source of truth.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LOCALES } from '../src/i18n/config.ts'

const localesDir = join(dirname(fileURLToPath(import.meta.url)), '../src/i18n/locales')
const load = (code) => JSON.parse(readFileSync(join(localesDir, `${code}.json`), 'utf8'))

const placeholders = (value) => (value.match(/\{\w+\}/g) ?? []).toSorted().join(',')
const tags = (value) =>
  (value.match(/<\/?[a-z][^>]*>/gi) ?? [])
    .map((tag) => tag.toLowerCase().replace(/"/g, "'"))
    .toSorted()
    .join(',')

const source = load('en')
const errors = []
const warnings = []

const declared = new Set(LOCALES.map((locale) => locale.code))
for (const file of readdirSync(localesDir)) {
  const code = file.replace(/\.json$/, '')
  if (!declared.has(code)) errors.push(`${file}: locale is not listed in src/i18n/config.ts`)
}

for (const { code } of LOCALES) {
  if (code === 'en') continue
  let catalog
  try {
    catalog = load(code)
  } catch {
    errors.push(`${code}: missing or invalid src/i18n/locales/${code}.json`)
    continue
  }
  for (const key of Object.keys(source)) {
    if (!(key in catalog)) {
      errors.push(`${code}: missing key "${key}"`)
      continue
    }
    const value = catalog[key]
    if (typeof value !== 'string' || value.trim() === '') {
      errors.push(`${code}: empty value for "${key}"`)
      continue
    }
    if (placeholders(value) !== placeholders(source[key])) {
      errors.push(`${code}: placeholders differ for "${key}"`)
    }
    if (tags(value) !== tags(source[key])) {
      errors.push(`${code}: inline HTML differs for "${key}"`)
    }
    if (value === source[key] && source[key].length > 40) {
      warnings.push(`${code}: "${key}" is identical to English`)
    }
  }
  for (const key of Object.keys(catalog)) {
    if (!(key in source)) errors.push(`${code}: unknown key "${key}"`)
  }
}

for (const warning of warnings) console.warn(`warn  ${warning}`)
for (const error of errors) console.error(`error ${error}`)
if (errors.length > 0) {
  console.error(`\n${errors.length} locale error(s).`)
  process.exit(1)
}
console.log(`Locale catalogs OK: ${LOCALES.length} locales, ${Object.keys(source).length} keys.`)
