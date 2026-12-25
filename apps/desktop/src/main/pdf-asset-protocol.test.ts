import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createPdfAssetHandler } from './pdf-asset-protocol.js'

vi.mock('electron', () => ({
  protocol: {
    registerSchemesAsPrivileged: vi.fn(),
    handle: vi.fn()
  }
}))

describe('pdf-asset-protocol', () => {
  it('serves allowlisted pdfjs assets and rejects traversal, bad hosts, and disallowed extensions', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-pdf-assets-'))
    try {
      await Promise.all([
        mkdir(join(root, 'cmaps')),
        mkdir(join(root, 'standard_fonts')),
        mkdir(join(root, 'wasm'))
      ])
      await Promise.all([
        writeFile(join(root, 'cmaps', 'Adobe-GB1-UCS2.bcmap'), 'cmap-data'),
        writeFile(join(root, 'standard_fonts', 'FoxitSerif.pfb'), 'font-data'),
        writeFile(join(root, 'wasm', 'openjpeg.wasm'), Uint8Array.from([0, 97, 115, 109])),
        writeFile(join(root, 'cmaps', 'evil.html'), '<script>alert(1)</script>'),
        writeFile(join(root, 'secret.txt'), 'secret')
      ])

      const handler = createPdfAssetHandler(root)

      const cmapRes = await handler(new Request('cowoo-asset://pdfjs/cmaps/Adobe-GB1-UCS2.bcmap'))
      expect(cmapRes.status).toBe(200)
      expect(cmapRes.headers.get('X-Content-Type-Options')).toBe('nosniff')
      expect(await cmapRes.text()).toBe('cmap-data')

      const fontRes = await handler(
        new Request('cowoo-asset://pdfjs/standard_fonts/FoxitSerif.pfb')
      )
      expect(fontRes.status).toBe(200)
      expect(await fontRes.text()).toBe('font-data')

      const wasmRes = await handler(new Request('cowoo-asset://pdfjs/wasm/openjpeg.wasm'))
      expect(wasmRes.status).toBe(200)
      expect(wasmRes.headers.get('Content-Type')).toBe('application/wasm')

      expect((await handler(new Request('cowoo-asset://pdfjs/cmaps/evil.html'))).status).toBe(403)
      expect((await handler(new Request('cowoo-asset://pdfjs/cmaps/..%2Fsecret.txt'))).status).toBe(
        400
      )
      expect(
        (await handler(new Request('cowoo-asset://other/cmaps/Adobe-GB1-UCS2.bcmap'))).status
      ).toBe(404)
      expect((await handler(new Request('cowoo-asset://pdfjs/cmaps/missing.bcmap'))).status).toBe(
        404
      )
      expect(
        (
          await handler(
            new Request('cowoo-asset://pdfjs/cmaps/Adobe-GB1-UCS2.bcmap', { method: 'POST' })
          )
        ).status
      ).toBe(405)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
