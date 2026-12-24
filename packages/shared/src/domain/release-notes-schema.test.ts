import { expect, it } from 'vitest'
import {
  compareAppVersions,
  RELEASE_NOTE_LOCALES,
  ReleaseNotesDocumentSchema,
  resolveLocalizedReleaseNotes,
  type ReleaseNotesDocument
} from './release-notes-schema.js'

const localized = {
  highlights: ['Faster startup.'],
  fullNotes: '### Performance\n\n- Faster startup.'
}

function createDocument(version = '0.18.0'): ReleaseNotesDocument {
  return {
    version,
    locales: Object.fromEntries(
      RELEASE_NOTE_LOCALES.map((locale) => [locale, { ...localized }])
    ) as ReleaseNotesDocument['locales']
  }
}

it('accepts every supported release-note locale and resolves the requested locale', () => {
  const document = createDocument()
  document.locales.ja = {
    highlights: ['起動が速くなりました。'],
    fullNotes: '### パフォーマンス\n\n- 起動が速くなりました。'
  }
  expect(ReleaseNotesDocumentSchema.parse(document)).toEqual(document)
  expect(resolveLocalizedReleaseNotes(document, 'ja')).toEqual(document.locales.ja)
  expect(resolveLocalizedReleaseNotes(document, 'zh-CN')).toEqual(document.locales.en)
})

it('rejects missing locales, invalid highlight counts, duplicates, and oversized text', () => {
  const missingLocale = createDocument()
  delete (missingLocale.locales as Partial<ReleaseNotesDocument['locales']>).ja
  expect(ReleaseNotesDocumentSchema.safeParse(missingLocale).success).toBe(false)

  for (const highlights of [
    [],
    ['One.', 'Two.', 'Three.', 'Four.'],
    ['Same.', 'same.'],
    ['x'.repeat(141)]
  ]) {
    const document = createDocument()
    document.locales.en.highlights = highlights
    expect(ReleaseNotesDocumentSchema.safeParse(document).success).toBe(false)
  }

  const oversized = createDocument()
  oversized.locales['zh-TW'].fullNotes = 'x'.repeat(12_001)
  expect(ReleaseNotesDocumentSchema.safeParse(oversized).success).toBe(false)
})

it('compares release versions including prerelease ordering', () => {
  expect(compareAppVersions('0.18.0', '0.17.9')).toBe(1)
  expect(compareAppVersions('v1.0.0', '1.0.0')).toBe(0)
  expect(compareAppVersions('1.0.0-beta.2', '1.0.0-beta.10')).toBe(-1)
  expect(compareAppVersions('1.0.0-rc.1', '1.0.0')).toBe(-1)
  expect(compareAppVersions('not-a-version', '1.0.0')).toBeNull()
})
