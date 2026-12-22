import type { MessageAttachment } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { formatQueueMultiAttachmentLabel } from './composer-folder-ingest'

const translate = (_key: string, opts: { count: number; defaultValue: string }) =>
  opts.defaultValue.replaceAll('{{count}}', String(opts.count))

const folderA: MessageAttachment = {
  id: 'dir-a',
  kind: 'folder',
  name: 'Parent',
  path: '/tmp/Parent'
}
const folderB: MessageAttachment = {
  id: 'dir-b',
  kind: 'folder',
  name: 'Child',
  path: '/tmp/Parent/Child'
}
const fileA: MessageAttachment = {
  id: 'file-a',
  kind: 'file',
  name: 'notes.txt',
  mimeType: 'text/plain',
  size: 12
}
const fileB: MessageAttachment = {
  id: 'file-b',
  kind: 'file',
  name: 'report.md',
  mimeType: 'text/markdown',
  size: 24
}

describe('formatQueueMultiAttachmentLabel', () => {
  it('uses folder and mixed counts even when queued message body is empty', () => {
    expect(formatQueueMultiAttachmentLabel([folderA, folderB], false, translate)).toBe('2 folders')
    expect(formatQueueMultiAttachmentLabel([folderA, folderB], true, translate)).toBe('2 folders')
    expect(formatQueueMultiAttachmentLabel([folderA, folderB, fileA], false, translate)).toBe(
      '3 attachments'
    )
    expect(formatQueueMultiAttachmentLabel([folderA, folderB, fileA], true, translate)).toBe(
      '3 attachments'
    )
  })

  it('preserves single-folder and non-folder empty/non-empty behavior', () => {
    expect(formatQueueMultiAttachmentLabel([folderA], false, translate)).toBeNull()
    expect(formatQueueMultiAttachmentLabel([folderA], true, translate)).toBeNull()
    expect(formatQueueMultiAttachmentLabel([fileA, fileB], false, translate)).toBeNull()
    expect(formatQueueMultiAttachmentLabel([fileA, fileB], true, translate)).toBe('2 files')
  })
})
