import { DOMParser as XmlParser } from '@xmldom/xmldom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { inspectSvg } from './svg-inspector'

const namespace = 'http://www.w3.org/2000/svg'
const xlink = 'http://www.w3.org/1999/xlink'
const parserError = 'http://www.w3.org/1999/xhtml'

beforeEach(() => vi.stubGlobal('DOMParser', XmlParser))
afterEach(() => vi.unstubAllGlobals())

it('recognizes standard namespace declarations and converts physical lengths', () => {
  const markup = `<svg xmlns="${namespace}" xmlns:xlink="${xlink}" width="1in" height="72pt"><use xlink:href="#local"/></svg>`
  expect(inspectSvg(markup, 'root')).toEqual({
    status: 'ready',
    size: { width: 96, height: 96 },
    hasDisabledFeatures: false
  })
})

it('uses viewBox dimensions for percentage lengths and leaves unresolved sizes to the browser', () => {
  expect(
    inspectSvg(`<svg xmlns="${namespace}" width="100%" viewBox="-10, 0, 40, 20"/>`, 'root')
  ).toMatchObject({
    status: 'ready',
    size: { width: 40, height: 20 }
  })
  expect(
    inspectSvg(`<svg xmlns="${namespace}" width="0" viewBox="0 0 0 0"/>`, 'root')
  ).toMatchObject({
    status: 'ready',
    size: undefined
  })
})

it.each([
  '<script/>',
  '<g onload="example()"/>',
  '<use href="javascript:example()"/>',
  '<image href="https://example.test/image.svg"/>',
  '<image href="//example.test/image.svg"/>',
  '<foreignObject/>',
  '<style>rect { fill: url(https://example.test/image.svg); }</style>'
])('detects isolated SVG features in %s', (feature) => {
  expect(inspectSvg(`<svg xmlns="${namespace}">${feature}</svg>`, 'root')).toMatchObject({
    status: 'ready',
    hasDisabledFeatures: true
  })
})

it('extracts the error location from a Chromium XML parsererror document', () => {
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString() {
        return new XmlParser().parseFromString(
          `<html xmlns="${parserError}"><body><parsererror><div>error on line 2 at column 7: Tag mismatch</div></parsererror><svg xmlns="${namespace}"/></body></html>`,
          'image/svg+xml'
        )
      }
    }
  )
  expect(inspectSvg('<svg>\n  <g></path>\n</svg>', 'root')).toMatchObject({
    status: 'error',
    diagnostic: {
      line: 2,
      column: 7,
      context: [
        { line: 1, text: '<svg>' },
        { line: 2, text: '  <g></path>' },
        { line: 3, text: '</svg>' }
      ]
    }
  })
})

it('distinguishes empty files from a missing SVG root', () => {
  expect(inspectSvg(' \n', 'root')).toEqual({ status: 'empty' })
  expect(inspectSvg('<xml/>', 'root')).toMatchObject({
    status: 'error',
    diagnostic: { message: 'root' }
  })
})
