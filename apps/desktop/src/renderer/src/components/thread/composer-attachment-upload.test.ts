import { afterEach, describe, expect, it, vi } from 'vitest'
import { WOO_THREAD_ID, type DaemonRuntimeInfo } from '@cowoo/shared'
import type { PendingComposerAttachment } from '@/state/composer-attachments-store'
import { uploadComposerAttachments } from './composer-attachment-upload'

const daemon: DaemonRuntimeInfo = {
  host: '127.0.0.1',
  port: 4321,
  token: 'tok',
  pid: 1,
  startedAt: 1,
  appVersion: '0.0.0'
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('uploadComposerAttachments folder handling', () => {
  it('skips HTTP uploads for folders while uploading files in order and setting sourceHint on collisions', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            attachment: {
              id: 'file-uploaded-1',
              kind: 'file',
              name: 'notes.txt',
              mimeType: 'text/plain',
              size: 5,
              isText: true
            }
          }),
          { status: 201 }
        )
    )
    vi.stubGlobal('fetch', fetchMock)

    const pending: PendingComposerAttachment[] = [
      {
        localId: 'f1',
        kind: 'folder',
        name: 'src',
        path: '/work/a/src',
        size: 0,
        previewUrl: null,
        dedupKey: 'folder:/work/a/src',
        entryCount: 4,
        entryCountTruncated: false,
        parentDir: 'a'
      },
      {
        localId: 'file1',
        kind: 'file',
        file: new Blob(['hello'], { type: 'text/plain' }),
        previewUrl: null,
        name: 'notes.txt',
        mimeType: 'text/plain',
        size: 5,
        dedupKey: 'path:/work/notes.txt',
        parentDir: 'work'
      },
      {
        localId: 'f2',
        kind: 'folder',
        name: 'src',
        path: '/work/b/src',
        size: 0,
        previewUrl: null,
        dedupKey: 'folder:/work/b/src',
        entryCount: 0,
        entryCountTruncated: false,
        parentDir: 'b'
      }
    ]

    const result = await uploadComposerAttachments(daemon, 'thread-1', pending)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.map((item) => item.kind)).toEqual(['folder', 'file', 'folder'])
    expect(result[0]).toMatchObject({ kind: 'folder', path: '/work/a/src', sourceHint: 'a' })
    expect(result[2]).toMatchObject({ kind: 'folder', path: '/work/b/src', sourceHint: 'b' })
  })

  it('uploads Woo attachments through the Woo conversation route', async () => {
    const calls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return new Response(
        JSON.stringify({
          attachment: {
            id: 'woo-file-1',
            kind: 'file',
            name: 'notes.txt',
            mimeType: 'text/plain',
            size: 5
          }
        }),
        { status: 201 }
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    const pending: PendingComposerAttachment[] = [
      {
        localId: 'woo-file',
        kind: 'file',
        file: new Blob(['hello'], { type: 'text/plain' }),
        previewUrl: null,
        name: 'notes.txt',
        mimeType: 'text/plain',
        size: 5,
        dedupKey: 'path:/tmp/notes.txt'
      }
    ]

    await uploadComposerAttachments(daemon, WOO_THREAD_ID, pending)
    expect(calls).toEqual([`http://127.0.0.1:4321/api/woo/attachments?name=notes.txt`])
  })

  it('never issues DELETE orphan cleanup for folder IDs when a later file upload fails', async () => {
    const calls: Array<{ url: string; method?: string }> = []
    let postCount = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, method: init?.method })
      if (init?.method === 'POST') {
        postCount += 1
        if (postCount === 1) {
          return new Response(
            JSON.stringify({
              attachment: {
                id: 'uploaded-file-1',
                kind: 'file',
                name: 'ok.txt',
                mimeType: 'text/plain',
                size: 3
              }
            }),
            { status: 201 }
          )
        }
        return new Response(JSON.stringify({ error: 'disk full' }), { status: 500 })
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const pending: PendingComposerAttachment[] = [
      {
        localId: 'dir-1',
        kind: 'folder',
        name: 'logs',
        path: '/tmp/logs',
        size: 0,
        previewUrl: null,
        dedupKey: 'folder:/tmp/logs'
      },
      {
        localId: 'file-1',
        kind: 'file',
        file: new Blob(['abc'], { type: 'text/plain' }),
        previewUrl: null,
        name: 'ok.txt',
        mimeType: 'text/plain',
        size: 3,
        dedupKey: 'path:/tmp/ok.txt'
      },
      {
        localId: 'file-2',
        kind: 'file',
        file: new Blob(['def'], { type: 'text/plain' }),
        previewUrl: null,
        name: 'fail.txt',
        mimeType: 'text/plain',
        size: 3,
        dedupKey: 'path:/tmp/fail.txt'
      }
    ]

    await expect(uploadComposerAttachments(daemon, 'thread-1', pending)).rejects.toThrow(
      'disk full'
    )
    const deleteCalls = calls.filter((call) => call.method === 'DELETE')
    expect(deleteCalls).toHaveLength(1)
    expect(deleteCalls[0]?.url).toContain('/attachments/uploaded-file-1')
  })
})
