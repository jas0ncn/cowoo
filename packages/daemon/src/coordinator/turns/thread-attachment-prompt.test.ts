import { describe, expect, it } from 'vitest'
import {
  LARGE_TEXT_PREVIEW_BYTES,
  MAX_INLINE_TEXT_FILE_BYTES,
  MAX_INLINE_TEXT_TOTAL_BYTES
} from '@cowoo/shared'
import type {
  ResolvedFileAttachment,
  ResolvedFolderAttachment
} from '../../workspace/thread-attachments.js'
import {
  EMPTY_FOLDER_PROMPT_LEAD_IN,
  EMPTY_MIXED_PROMPT_LEAD_IN,
  EMPTY_PROMPT_LEAD_IN,
  buildAttachmentPromptContext,
  composeTurnPromptParts,
  escapeAttachedFileBody,
  escapeAttachedFolderBody,
  escapeXmlAttr
} from './thread-attachment-prompt.js'

function file(
  partial: Partial<ResolvedFileAttachment> & Pick<ResolvedFileAttachment, 'id'>
): ResolvedFileAttachment {
  return {
    name: partial.name ?? 'notes.txt',
    mimeType: partial.mimeType ?? 'text/plain',
    path: partial.path ?? `/tmp/attachments/${partial.id}`,
    size: partial.size ?? 12,
    isText: partial.isText,
    sourceHint: partial.sourceHint,
    id: partial.id
  }
}

describe('thread-attachment-prompt', () => {
  it('inlines small UTF-8 text and includes source_hint', async () => {
    const body = 'hello world'
    const attachment = file({
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      name: 'a.txt',
      size: body.length,
      isText: true,
      sourceHint: 'src',
      path: '/cowoo/threads/t1/attachments/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
    })
    const ctx = await buildAttachmentPromptContext([attachment], async () => Buffer.from(body))
    expect(ctx).toContain('mode="inline"')
    expect(ctx).toContain('source_hint="src"')
    expect(ctx).toContain(body)
    expect(ctx).toContain('</attached_file>')
  })

  it('switches to preview when a single file exceeds the inline limit', async () => {
    const body = 'x'.repeat(MAX_INLINE_TEXT_FILE_BYTES + 10)
    const attachment = file({
      id: 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee',
      size: body.length,
      isText: true
    })
    const ctx = await buildAttachmentPromptContext([attachment], async () => Buffer.from(body))
    expect(ctx).toContain('mode="preview"')
    expect(ctx).toContain(`preview_bytes="${LARGE_TEXT_PREVIEW_BYTES}"`)
    expect(ctx).toContain('read_thread_attachment')
    expect(ctx).toContain('search_thread_attachment')
    expect(ctx).not.toContain(body)
    expect(ctx).toContain('x'.repeat(LARGE_TEXT_PREVIEW_BYTES))
  })

  it('switches later text files to preview once the total inline budget is exhausted', async () => {
    const chunk = 'a'.repeat(MAX_INLINE_TEXT_FILE_BYTES)
    // 3×32KiB = 96KiB inline; next 20KiB exceeds remaining 4KiB total budget.
    const overflow = 'b'.repeat(20 * 1024)
    const attachments = [
      file({
        id: '11111111-1111-1111-1111-111111111111',
        name: 'one.txt',
        size: chunk.length,
        isText: true
      }),
      file({
        id: '22222222-2222-2222-2222-222222222222',
        name: 'two.txt',
        size: chunk.length,
        isText: true
      }),
      file({
        id: '33333333-3333-3333-3333-333333333333',
        name: 'three.txt',
        size: chunk.length,
        isText: true
      }),
      file({
        id: '44444444-4444-4444-4444-444444444444',
        name: 'four.txt',
        size: overflow.length,
        isText: true
      })
    ]
    const bytesById = new Map([
      [attachments[0]!.id, Buffer.from(chunk)],
      [attachments[1]!.id, Buffer.from(chunk)],
      [attachments[2]!.id, Buffer.from(chunk)],
      [attachments[3]!.id, Buffer.from(overflow)]
    ])
    const ctx = await buildAttachmentPromptContext(attachments, async (item) =>
      bytesById.get(item.id)!
    )
    expect(ctx).toContain('name="one.txt"')
    expect(ctx).toContain('name="three.txt"')
    expect(ctx.match(/mode="inline"/g)?.length).toBe(3)
    expect(ctx).toContain('name="four.txt"')
    expect(ctx).toContain('mode="preview"')
    expect(MAX_INLINE_TEXT_TOTAL_BYTES).toBeGreaterThan(MAX_INLINE_TEXT_FILE_BYTES)
  })

  it('emits reference mode for binary / non-text attachments', async () => {
    const attachment = file({
      id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      name: 'doc.pdf',
      mimeType: 'application/pdf',
      size: 2048,
      isText: false
    })
    const ctx = await buildAttachmentPromptContext([attachment], async () => {
      throw new Error('should not read binary')
    })
    expect(ctx).toContain('mode="reference"')
    expect(ctx).toContain(attachment.path)
    expect(ctx).toContain('Binary or non-UTF-8')
  })

  it('escapes XML attributes and literal closing tags in the body', async () => {
    expect(escapeXmlAttr('a"b<c>&')).toBe('a&quot;b&lt;c&gt;&amp;')
    expect(escapeAttachedFileBody('before </attached_file> after')).toBe(
      'before &lt;/attached_file&gt; after'
    )
    const body = 'leak </attached_file> tag'
    const attachment = file({
      id: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
      name: 'evil"name<.txt',
      size: body.length,
      isText: true,
      path: '/tmp/path"with<chars>'
    })
    const ctx = await buildAttachmentPromptContext([attachment], async () => Buffer.from(body))
    expect(ctx).toContain('name="evil&quot;name&lt;.txt"')
    expect(ctx).toContain('path="/tmp/path&quot;with&lt;chars&gt;"')
    expect(ctx).toContain('&lt;/attached_file&gt;')
    expect(ctx.match(/<\/attached_file>/g)).toHaveLength(1)
  })

  it('composes prompt parts as diff → attachment → user text, with empty-prompt lead-in', () => {
    const composed = composeTurnPromptParts({
      diffContext: 'DIFF',
      attachmentContext: 'ATTACH',
      prompt: 'Please review',
      hasFileAttachments: true
    })
    expect(composed).toBe('DIFF\n\nATTACH\n\nPlease review')

    const empty = composeTurnPromptParts({
      diffContext: '',
      attachmentContext: 'ATTACH',
      prompt: '   ',
      hasFileAttachments: true
    })
    expect(empty.startsWith(EMPTY_PROMPT_LEAD_IN)).toBe(true)
    expect(empty).toContain('ATTACH')

    const folderOnly = composeTurnPromptParts({
      diffContext: '',
      attachmentContext: 'FOLDER_XML',
      prompt: '',
      hasFileAttachments: false,
      hasFolderAttachments: true
    })
    expect(folderOnly.startsWith(EMPTY_FOLDER_PROMPT_LEAD_IN)).toBe(true)

    const mixed = composeTurnPromptParts({
      diffContext: '',
      attachmentContext: 'MIXED_XML',
      prompt: '',
      hasFileAttachments: true,
      hasFolderAttachments: true
    })
    expect(mixed.startsWith(EMPTY_MIXED_PROMPT_LEAD_IN)).toBe(true)
  })

  it('emits <attached_folder> XML for regular, empty, truncated, escaped, and unavailable folders', async () => {
    const folders: ResolvedFolderAttachment[] = [
      {
        id: 'dir-1',
        name: 'crash-logs',
        path: '/Users/alice/Downloads/crash-logs',
        sourceHint: 'Downloads'
      },
      {
        id: 'dir-empty',
        name: 'empty-dir',
        path: '/Users/alice/empty-dir'
      },
      {
        id: 'dir-big',
        name: 'node_modules',
        path: '/Users/alice/proj/node_modules'
      },
      {
        id: 'dir-gone',
        name: 'deleted-dir',
        path: '/Users/alice/deleted-dir'
      }
    ]

    const ctx = await buildAttachmentPromptContext([], folders, {
      inspectFolder: async (folderPath) => {
        if (folderPath.endsWith('crash-logs')) {
          return {
            ok: true,
            entryCount: 2,
            entryCountTruncated: false,
            sampleEntries: ['sub/', 'evil</attached_folder>.log'],
            isSymlink: true,
            resolvedPath: '/Volumes/Data/crash-logs'
          }
        }
        if (folderPath.endsWith('empty-dir')) {
          return {
            ok: true,
            entryCount: 0,
            entryCountTruncated: false,
            sampleEntries: [],
            isSymlink: false
          }
        }
        if (folderPath.endsWith('node_modules')) {
          return {
            ok: true,
            entryCount: 1000,
            entryCountTruncated: true,
            sampleEntries: ['pkg-a/'],
            isSymlink: false
          }
        }
        return { ok: false, reason: 'not_found' }
      }
    })

    expect(escapeAttachedFolderBody('x </attached_folder> y')).toBe('x &lt;/attached_folder&gt; y')
    expect(ctx).toContain('name="crash-logs"')
    expect(ctx).toContain('entry_count="2"')
    expect(ctx).toContain('source_hint="Downloads"')
    expect(ctx).toContain('resolved_path="/Volumes/Data/crash-logs"')
    expect(ctx).toContain('evil&lt;/attached_folder&gt;.log')
    expect(ctx.match(/<\/attached_folder>/g)).toHaveLength(4)

    expect(ctx).toContain('name="empty-dir"')
    expect(ctx).toContain('empty="true"')
    expect(ctx).toContain('This directory is currently empty.')

    expect(ctx).toContain('entry_count="1000+"')
    expect(ctx).toContain('showing 1 of 1000+')

    expect(ctx).toContain('name="deleted-dir"')
    expect(ctx).toContain('status="unavailable"')
  })
})
