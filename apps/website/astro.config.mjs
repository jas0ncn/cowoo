import sitemap from '@astrojs/sitemap'
import { defineConfig } from 'astro/config'
import { DEFAULT_LOCALE, LOCALES, SITE_URL, localePath } from './src/i18n/config.ts'

export default defineConfig({
  site: SITE_URL,
  server: { port: 4322 },
  build: { format: 'directory' },
  devToolbar: { enabled: false },
  redirects: Object.fromEntries(
    LOCALES.map(({ code }) => [
      `${localePath(code)}windows/`,
      `${localePath(code, 'download')}#windows`
    ])
  ),
  i18n: {
    defaultLocale: DEFAULT_LOCALE,
    locales: LOCALES.map((locale) =>
      locale.path ? { path: locale.path, codes: [locale.hreflang] } : locale.code
    ),
    routing: { prefixDefaultLocale: false }
  },
  // The mockups read the desktop app's locale catalogs (src/i18n/app-strings.ts), which live outside
  // this standalone project, so the dev server must be allowed to serve them.
  vite: { server: { fs: { allow: ['../..'] } } },
  integrations: [
    sitemap({
      i18n: {
        defaultLocale: DEFAULT_LOCALE,
        locales: Object.fromEntries(
          LOCALES.map((locale) => [locale.path || locale.code, locale.hreflang])
        )
      }
    })
  ]
})
