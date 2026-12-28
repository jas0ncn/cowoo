import { describe, expect, it } from 'vitest'
import {
  HTML_PREVIEW_CSP,
  parseHtmlPreviewMessage,
  prepareHtmlPreviewDocument
} from './html-preview-document'

describe('html-preview-document', () => {
  it('enforces a strict CSP blocking http:, file:, external connect-src, forms, objects, frames, and base-uri', () => {
    expect(HTML_PREVIEW_CSP).toContain("default-src 'none'")
    expect(HTML_PREVIEW_CSP).toContain('connect-src data: blob:')
    expect(HTML_PREVIEW_CSP).toContain("form-action 'none'")
    expect(HTML_PREVIEW_CSP).toContain("object-src 'none'")
    expect(HTML_PREVIEW_CSP).toContain("frame-src 'none'")
    expect(HTML_PREVIEW_CSP).toContain("base-uri 'none'")
    expect(HTML_PREVIEW_CSP).not.toMatch(/\bhttp:/i)
    expect(HTML_PREVIEW_CSP).not.toMatch(/\bfile:/i)
    expect(HTML_PREVIEW_CSP).toContain("script-src 'unsafe-inline' 'unsafe-eval' https: blob:")
    expect(HTML_PREVIEW_CSP).toContain("style-src 'unsafe-inline' https: data: blob:")
  })

  it('injects CSP and bridge script immediately after <head> in full documents, skipping leading comments', () => {
    const raw =
      '<!-- leading <head> comment -->\n<!DOCTYPE html>\n<!-- another -->\n<html lang="en">\n<head data-x="1"><title>Demo</title></head><body>Hi</body></html>'
    const prepared = prepareHtmlPreviewDocument(raw, 'token-123')
    const headEnd = prepared.indexOf('<head data-x="1">') + '<head data-x="1">'.length
    const cspIdx = prepared.indexOf('<meta http-equiv="Content-Security-Policy"')
    const titleIdx = prepared.indexOf('<title>Demo</title>')

    expect(cspIdx).toBe(headEnd)
    expect(prepared.indexOf('token-123')).toBeGreaterThan(cspIdx)
    expect(titleIdx).toBeGreaterThan(prepared.indexOf('</script>'))
  })

  it('wraps injected tags in <head> when <head> is absent after <html>, <!DOCTYPE>, or in fragments', () => {
    const noHead = '<!doctype html><html class="dark"><body><h1>Hello</h1></body></html>'
    const preparedNoHead = prepareHtmlPreviewDocument(noHead, 'tok-a')
    expect(preparedNoHead).toMatch(
      /^<!doctype html><html class="dark"><head><meta http-equiv="Content-Security-Policy"/
    )
    expect(preparedNoHead).toContain('</script></head><body><h1>Hello</h1></body></html>')

    const doctypeOnly = '<!DOCTYPE html><body><h1>Doc</h1></body>'
    const preparedDoctype = prepareHtmlPreviewDocument(doctypeOnly, 'tok-b')
    expect(preparedDoctype).toMatch(
      /^<!DOCTYPE html><head><meta http-equiv="Content-Security-Policy"/
    )
    expect(preparedDoctype).toContain('</script></head><body><h1>Doc</h1></body>')

    const fragment = '<div class="card">Fragment</div>'
    const preparedFragment = prepareHtmlPreviewDocument(fragment, 'tok-c')
    expect(preparedFragment).toMatch(/^<head><meta http-equiv="Content-Security-Policy"/)
    expect(preparedFragment).toContain('</script></head><div class="card">Fragment</div>')
  })

  it('parses valid bridge messages and rejects spoofed or malformed payloads', () => {
    expect(
      parseHtmlPreviewMessage(
        {
          type: 'cowoo-html-preview:link',
          token: 'secret-token',
          href: 'https://example.com/docs',
          shiftKey: true
        },
        'secret-token'
      )
    ).toEqual({
      type: 'link',
      href: 'https://example.com/docs',
      shiftKey: true
    })

    expect(
      parseHtmlPreviewMessage(
        {
          type: 'cowoo-html-preview:sandbox-limited',
          token: 'secret-token',
          reason: 'print'
        },
        'secret-token'
      )
    ).toEqual({
      type: 'sandbox-limited',
      reason: 'print'
    })

    expect(
      parseHtmlPreviewMessage(
        {
          type: 'cowoo-html-preview:element-picked',
          token: 'secret-token',
          selector: 'main > button.cta',
          tagName: 'button',
          textSnippet: 'Start Free',
          bboxNorm: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 }
        },
        'secret-token'
      )
    ).toEqual({
      type: 'element-picked',
      selector: 'main > button.cta',
      tagName: 'button',
      textSnippet: 'Start Free',
      bboxNorm: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 }
    })

    for (const invalid of [
      null,
      'string',
      { type: 'cowoo-html-preview:link', token: 'wrong', href: 'https://example.com' },
      {
        type: 'cowoo-html-preview:element-picked',
        token: 'wrong',
        selector: 'button',
        tagName: 'button',
        textSnippet: 'Click'
      },
      { type: 'cowoo-html-preview:link', token: 'secret-token', href: '' },
      { type: 'cowoo-html-preview:link', token: 'secret-token', href: 'a'.repeat(4097) },
      { type: 'cowoo-html-preview:sandbox-limited', token: 'secret-token', reason: 'unknown' },
      { type: 'other-event', token: 'secret-token', href: 'https://example.com' }
    ]) {
      expect(parseHtmlPreviewMessage(invalid, 'secret-token')).toBeNull()
    }

    expect(
      parseHtmlPreviewMessage(
        { type: 'cowoo-html-preview:link', token: '', href: 'https://example.com' },
        ''
      )
    ).toBeNull()
  })
})
