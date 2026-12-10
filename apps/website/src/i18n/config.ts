export interface LocaleInfo {
  /** Matches the catalog name used by the desktop app (apps/desktop/src/shared/i18n/locales). */
  readonly code: string
  /** URL segment. The default locale is served from the site root and has no segment. */
  readonly path: string
  /** Native name shown in the language switcher. */
  readonly label: string
  readonly hreflang: string
  readonly ogLocale: string
}

export const LOCALES = [
  { code: 'en', path: '', label: 'English', hreflang: 'en', ogLocale: 'en_US' },
  { code: 'zh-CN', path: 'zh-cn', label: '简体中文', hreflang: 'zh-CN', ogLocale: 'zh_CN' },
  { code: 'zh-TW', path: 'zh-tw', label: '繁體中文', hreflang: 'zh-TW', ogLocale: 'zh_TW' },
  { code: 'ja', path: 'ja', label: '日本語', hreflang: 'ja', ogLocale: 'ja_JP' },
  { code: 'ko', path: 'ko', label: '한국어', hreflang: 'ko', ogLocale: 'ko_KR' },
  { code: 'es', path: 'es', label: 'Español', hreflang: 'es', ogLocale: 'es_ES' },
  { code: 'ru', path: 'ru', label: 'Русский', hreflang: 'ru', ogLocale: 'ru_RU' },
  { code: 'th', path: 'th', label: 'ไทย', hreflang: 'th', ogLocale: 'th_TH' },
  { code: 'id', path: 'id', label: 'Bahasa Indonesia', hreflang: 'id', ogLocale: 'id_ID' }
] as const satisfies readonly LocaleInfo[]

export type LocaleCode = (typeof LOCALES)[number]['code']
export type InfoPagePath = 'download' | 'code-signing'

export const DEFAULT_LOCALE: LocaleCode = 'en'

export const SITE_URL = 'https://cowoo.dev'

export function getLocale(code: string): LocaleInfo {
  return LOCALES.find((locale) => locale.code === code) ?? LOCALES[0]
}

/** Site-relative path for a locale, always with leading and trailing slashes. */
export function localePath(code: string, page?: InfoPagePath): string {
  const { path } = getLocale(code)
  const root = path ? `/${path}/` : '/'
  return page ? `${root}${page}/` : root
}
