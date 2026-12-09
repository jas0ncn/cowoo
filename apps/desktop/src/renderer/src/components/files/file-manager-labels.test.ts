import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import enCatalog from '../../../../shared/i18n/locales/en.json'
import esCatalog from '../../../../shared/i18n/locales/es.json'
import idCatalog from '../../../../shared/i18n/locales/id.json'
import jaCatalog from '../../../../shared/i18n/locales/ja.json'
import koCatalog from '../../../../shared/i18n/locales/ko.json'
import ruCatalog from '../../../../shared/i18n/locales/ru.json'
import thCatalog from '../../../../shared/i18n/locales/th.json'
import zhCnCatalog from '../../../../shared/i18n/locales/zh-CN.json'
import zhTwCatalog from '../../../../shared/i18n/locales/zh-TW.json'
import {
  fileManagerActionLabel,
  fileManagerErrorMessage,
  resolveFileManagerMode
} from './file-manager-labels'

const LOCALE_CATALOGS: Record<string, { fileManager?: Record<string, unknown> }> = {
  en: enCatalog,
  'zh-CN': zhCnCatalog,
  'zh-TW': zhTwCatalog,
  ja: jaCatalog,
  ko: koCatalog,
  es: esCatalog,
  id: idCatalog,
  ru: ruCatalog,
  th: thCatalog
}

const REQUIRED_FILE_MANAGER_KEYS = [
  'revealMac',
  'revealWindows',
  'revealLinux',
  'openFolderMac',
  'openFolderWindows',
  'openFolderLinux',
  'copyPath',
  'errorNotFound',
  'errorPermissionDenied',
  'errorOpenFailed'
] as const

const fallbackT = ((_key: string, defaultValue?: string) => defaultValue ?? _key) as TFunction

describe('file-manager-labels', () => {
  it('resolves reveal for files and macOS bundles, and open_dir for ordinary directories', () => {
    expect(resolveFileManagerMode('README.md', false, 'darwin')).toBe('reveal')
    expect(resolveFileManagerMode('Cowoo.app', true, 'darwin')).toBe('reveal')
    expect(resolveFileManagerMode('mac-arm64', true, 'darwin')).toBe('open_dir')

    expect(resolveFileManagerMode('README.md', false, 'win32')).toBe('reveal')
    expect(resolveFileManagerMode('Cowoo.app', true, 'win32')).toBe('open_dir')
    expect(resolveFileManagerMode('mac-arm64', true, 'win32')).toBe('open_dir')

    expect(resolveFileManagerMode('README.md', false, 'linux')).toBe('reveal')
    expect(resolveFileManagerMode('Cowoo.app', true, 'linux')).toBe('open_dir')
    expect(resolveFileManagerMode('mac-arm64', true, 'linux')).toBe('open_dir')
  })

  it('maps platform labels and error messages consistently', () => {
    expect(fileManagerActionLabel(fallbackT, 'reveal', 'darwin')).toBe('Reveal in Finder')
    expect(fileManagerActionLabel(fallbackT, 'open_dir', 'darwin')).toBe('Open in Finder')
    expect(fileManagerActionLabel(fallbackT, 'reveal', 'win32')).toBe('Show in File Explorer')
    expect(fileManagerActionLabel(fallbackT, 'open_dir', 'win32')).toBe('Open in File Explorer')
    expect(fileManagerActionLabel(fallbackT, 'reveal', 'linux')).toBe('Show in File Manager')
    expect(fileManagerActionLabel(fallbackT, 'open_dir', 'linux')).toBe('Open in File Manager')

    expect(fileManagerErrorMessage(fallbackT, 'not_found')).toBe(
      'Path does not exist or has been moved'
    )
    expect(fileManagerErrorMessage(fallbackT, 'permission_denied')).toBe(
      'No permission to access this path. Check system permissions.'
    )
    expect(fileManagerErrorMessage(fallbackT, 'open_failed')).toBe(
      'Unable to open this path in file manager'
    )
  })

  it('provides all 10 non-empty fileManager keys across all 9 locale catalogs', () => {
    for (const [locale, catalog] of Object.entries(LOCALE_CATALOGS)) {
      expect(catalog.fileManager, `${locale}.json missing fileManager namespace`).toBeDefined()
      for (const key of REQUIRED_FILE_MANAGER_KEYS) {
        const value = catalog.fileManager?.[key]
        expect(typeof value, `${locale}.json fileManager.${key} should be string`).toBe('string')
        expect(
          String(value).trim().length,
          `${locale}.json fileManager.${key} should be non-empty`
        ).toBeGreaterThan(0)
      }
    }
  })
})
