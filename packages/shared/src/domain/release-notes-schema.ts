import { z } from 'zod'
import type { SupportedUiLocale } from '../i18n/ui-locale'

export const RELEASE_NOTE_LOCALES = [
  'en',
  'es',
  'id',
  'ja',
  'ko',
  'ru',
  'th',
  'zh-CN',
  'zh-TW'
] as const satisfies readonly SupportedUiLocale[]

export const ReleaseNoteLocaleSchema = z.enum(RELEASE_NOTE_LOCALES)
export type ReleaseNoteLocale = z.infer<typeof ReleaseNoteLocaleSchema>

const MAX_HIGHLIGHTS = 3
const MAX_HIGHLIGHT_LENGTH = 140
const MAX_FULL_NOTES_LENGTH = 12_000
const RELEASE_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

export const LocalizedReleaseNotesSchema = z.object({
  highlights: z
    .array(z.string().trim().min(1).max(MAX_HIGHLIGHT_LENGTH))
    .min(1)
    .max(MAX_HIGHLIGHTS)
    .refine(
      (highlights) =>
        new Set(highlights.map((highlight) => highlight.toLowerCase())).size === highlights.length,
      'Release note highlights must be unique.'
    ),
  fullNotes: z.string().trim().min(1).max(MAX_FULL_NOTES_LENGTH)
})
export type LocalizedReleaseNotes = z.infer<typeof LocalizedReleaseNotesSchema>

export const ReleaseNotesDocumentSchema = z.object({
  version: z.string().trim().regex(RELEASE_VERSION_PATTERN),
  locales: z.object({
    en: LocalizedReleaseNotesSchema,
    es: LocalizedReleaseNotesSchema,
    id: LocalizedReleaseNotesSchema,
    ja: LocalizedReleaseNotesSchema,
    ko: LocalizedReleaseNotesSchema,
    ru: LocalizedReleaseNotesSchema,
    th: LocalizedReleaseNotesSchema,
    'zh-CN': LocalizedReleaseNotesSchema,
    'zh-TW': LocalizedReleaseNotesSchema
  })
})
export type ReleaseNotesDocument = z.infer<typeof ReleaseNotesDocumentSchema>

export const ReleaseNotesStateSchema = z.object({
  current: ReleaseNotesDocumentSchema.nullable(),
  pending: ReleaseNotesDocumentSchema.nullable()
})
export type ReleaseNotesState = z.infer<typeof ReleaseNotesStateSchema>

export const UpdateReleaseStateSchema = z.object({
  lastRunVersion: z.string().nullable(),
  pendingReleaseNotesVersion: z.string().nullable(),
  lastShownReleaseNotesVersion: z.string().nullable()
})
export type UpdateReleaseState = z.infer<typeof UpdateReleaseStateSchema>

export function createInitialUpdateReleaseState(): UpdateReleaseState {
  return {
    lastRunVersion: null,
    pendingReleaseNotesVersion: null,
    lastShownReleaseNotesVersion: null
  }
}

export function resolveLocalizedReleaseNotes(
  document: ReleaseNotesDocument,
  locale: SupportedUiLocale
): LocalizedReleaseNotes {
  return document.locales[locale] ?? document.locales.en
}

function parseVersion(version: string): { core: number[]; prerelease: string[] } | null {
  const match = VERSION_PATTERN.exec(version.trim())
  if (!match) return null
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4]?.split('.') ?? []
  }
}

export function compareAppVersions(left: string, right: string): number | null {
  const leftVersion = parseVersion(left)
  const rightVersion = parseVersion(right)
  if (!leftVersion || !rightVersion) return null
  for (let index = 0; index < leftVersion.core.length; index += 1) {
    const difference = leftVersion.core[index]! - rightVersion.core[index]!
    if (difference !== 0) return Math.sign(difference)
  }
  if (!leftVersion.prerelease.length && !rightVersion.prerelease.length) return 0
  if (!leftVersion.prerelease.length) return 1
  if (!rightVersion.prerelease.length) return -1
  const count = Math.max(leftVersion.prerelease.length, rightVersion.prerelease.length)
  for (let index = 0; index < count; index += 1) {
    const leftPart = leftVersion.prerelease[index]
    const rightPart = rightVersion.prerelease[index]
    if (leftPart === undefined) return -1
    if (rightPart === undefined) return 1
    if (leftPart === rightPart) continue
    const leftNumeric = /^\d+$/.test(leftPart)
    const rightNumeric = /^\d+$/.test(rightPart)
    if (leftNumeric && rightNumeric) return Math.sign(Number(leftPart) - Number(rightPart))
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1
    return leftPart < rightPart ? -1 : 1
  }
  return 0
}
