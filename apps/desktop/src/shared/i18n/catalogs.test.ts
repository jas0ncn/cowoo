import { ENGINE_DISPLAY_NAMES, SUPPORTED_UI_LOCALES } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { createCowooI18n } from '../../../../../packages/shared/src/i18n/cowoo-i18n-factory.js'
import { desktopCatalogOptions } from './desktop-catalogs.js'
import en from './locales/en.json'
import zhCN from './locales/zh-CN.json'
import zhTW from './locales/zh-TW.json'

const translatedLocales = SUPPORTED_UI_LOCALES.filter((locale) => locale !== 'en')

const catalogEntries = (catalog: Record<string, Record<string, string>>) =>
  Object.entries(catalog)
    .flatMap(([group, entries]) =>
      Object.entries(entries).map(([key, value]) => ({
        key: `${group}.${key}`,
        placeholders: (value.match(/{{[^}]+}}/g) ?? []).toSorted()
      }))
    )
    .toSorted((a, b) => a.key.localeCompare(b.key))

describe('desktop translations', () => {
  it('uses the canonical English display name for every engine', () => {
    expect(en.engineNames).toEqual(ENGINE_DISPLAY_NAMES)
  })

  it.each(translatedLocales)(
    'keeps keys and interpolation placeholders in sync for %s',
    async (locale) => {
      const catalog = await desktopCatalogOptions.loadCatalog(locale)
      expect(catalog).toBeDefined()
      if (!catalog) throw new Error(`Missing catalog for ${locale}`)
      expect(catalog.diff.title).toContain('Git')

      const expected = catalogEntries(en)
      const pluralKeys = expected.filter(({ key }) => key.endsWith('_other'))
      for (const category of new Intl.PluralRules(locale).resolvedOptions().pluralCategories) {
        if (category !== 'one' && category !== 'other') {
          for (const { key, placeholders } of pluralKeys) {
            expected.push({ key: key.replace(/_other$/, `_${category}`), placeholders })
          }
        }
      }
      expect(catalogEntries(catalog)).toEqual(
        expected.toSorted((a, b) => a.key.localeCompare(b.key))
      )
    }
  )

  it.each(translatedLocales)('switches explicitly to %s and back to English', async (locale) => {
    const controller = createCowooI18n(desktopCatalogOptions)
    expect(await controller.setLanguage(locale, 'en-US')).toBe(locale)
    expect(controller.i18n.exists('workspace.send', { fallbackLng: false })).toBe(true)
    expect(await controller.setLanguage('en')).toBe('en')
    expect(controller.translate('workspace.send', 'Send')).toBe(en.workspace.send)
  })

  it.each([
    ['ja-JP', 'ja'],
    ['ko-KR', 'ko'],
    ['ru-RU', 'ru'],
    ['es-419', 'es'],
    ['id-ID', 'id'],
    ['th-TH', 'th'],
    ['fr-FR', 'en']
  ] as const)('resolves system locale %s to %s', async (systemLocale, locale) => {
    const controller = createCowooI18n(desktopCatalogOptions)
    expect(await controller.setLanguage('system', systemLocale)).toBe(locale)
    expect(controller.i18n.resolvedLanguage).toBe(locale)
  })

  it.each([
    ['ru', 1, 'Выполнена 1 команда'],
    ['ru', 2, 'Выполнено 2 команды'],
    ['ru', 5, 'Выполнено 5 команд'],
    ['es', 1_000_000, 'Se ejecutaron 1000000 comandos']
  ] as const)('renders %s command counts for %d', async (locale, count, expected) => {
    const controller = createCowooI18n(desktopCatalogOptions)
    await controller.setLanguage(locale)
    expect(controller.i18n.t('trace.commands', { count })).toBe(expected)
  })

  it.each([
    ['zh-Hans-CN', 'zh-CN', zhCN],
    ['zh-SG', 'zh-CN', zhCN],
    ['zh-Hant', 'zh-TW', zhTW],
    ['zh-TW', 'zh-TW', zhTW],
    ['zh-HK', 'zh-TW', zhTW],
    ['zh-MO', 'zh-TW', zhTW]
  ])('loads %s as %s and switches back to English', async (systemLocale, locale, catalog) => {
    const controller = createCowooI18n(desktopCatalogOptions)

    expect(await controller.setLanguage('system', systemLocale)).toBe(locale)
    expect(controller.translate('workspace.send', 'Send')).toBe(catalog.workspace.send)

    expect(await controller.setLanguage('en', systemLocale)).toBe('en')
    expect(controller.translate('workspace.send', 'Send')).toBe(en.workspace.send)
  })
})
