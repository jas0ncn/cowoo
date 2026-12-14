import { expect, it } from 'vitest'
import { UsageEventSchema } from '../protocol/usage-events.js'
import {
  FileBrowserPreviewSchema,
  isSvgFilePath,
  resolveFilePreviewKind
} from './workspace-file-schema.js'

it.each([
  ['docs/ReadMe.MD', 'markdown'],
  ['file.markdown', 'markdown'],
  ['file.mdown', 'markdown'],
  ['C:\\docs\\file.HTM', 'html'],
  ['file.HTML', 'html'],
  ['folder.svg/logo.SvG', 'svg'],
  ['file.MMD', 'mermaid'],
  ['file.Mermaid', 'mermaid'],
  ['file.CSV', 'csv'],
  ['file.TSV', 'tsv'],
  ['file.JsOn', 'json'],
  ['file.YAML', 'yaml'],
  ['file.yMl', 'yaml'],
  ['file.svg?download', null],
  ['file.svg/archive.txt', null],
  ['file.json.bak', null],
  ['file', null]
])('classifies %s as %s', (path, expected) => {
  expect(resolveFilePreviewKind(path)).toBe(expected)
  expect(isSvgFilePath(path)).toBe(expected === 'svg')
})

it('preserves SVG image fallbacks and validates the optional fallback reason', () => {
  const image = { kind: 'image', path: 'diagram.svg', workspacePath: null }
  expect(FileBrowserPreviewSchema.parse(image)).toEqual(image)
  const fallback = { ...image, fallbackReason: 'exceeds_text_limit' }
  expect(FileBrowserPreviewSchema.parse(fallback)).toEqual(fallback)
  expect(FileBrowserPreviewSchema.safeParse({ ...image, fallbackReason: 'error' }).success).toBe(
    false
  )
})

it.each(['svg', 'mermaid', 'csv', 'tsv', 'json', 'yaml'])(
  'accepts %s preview usage events',
  (file_type) => {
    const event = {
      name: 'file_preview_finished',
      file_type,
      has_line: false,
      outcome: 'success',
      load_time: 'under_1s'
    }
    expect(UsageEventSchema.parse(event)).toEqual(event)
  }
)
