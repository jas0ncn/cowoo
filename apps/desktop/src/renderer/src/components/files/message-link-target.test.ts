import { expect, it } from 'vitest'
import { isInlineCodeFilePath, messageLinkTarget, PLAIN_TEXT_LINK_RE } from './message-link-target'

it('routes web URLs and local file links including line references', () => {
  expect(messageLinkTarget('http://example.com')).toEqual({
    kind: 'web',
    url: 'http://example.com/'
  })
  expect(messageLinkTarget('file:///some%20repo/readme.md#L12')).toEqual({
    kind: 'file',
    path: '/some repo/readme.md',
    line: 12
  })
  expect(messageLinkTarget('src/app.ts:20:3')).toEqual({
    kind: 'file',
    path: 'src/app.ts',
    line: 20
  })
  expect(messageLinkTarget('./next.md', '/repo/doc.md')).toEqual({
    kind: 'file',
    path: '/repo/next.md'
  })
  expect(messageLinkTarget('../repos/a%20b.md#L3', '/repo/docs/x.md')).toEqual({
    kind: 'file',
    path: '/repo/repos/a b.md',
    line: 3
  })
  expect(messageLinkTarget('../a.md', 'C:\\repo\\docs\\x.md')).toEqual({
    kind: 'file',
    path: 'C:\\repo\\a.md'
  })
  expect(messageLinkTarget('skill_handler.go:473')).toEqual({
    kind: 'file',
    path: 'skill_handler.go',
    line: 473
  })
  expect(messageLinkTarget('javascript:alert(1)')).toBeNull()
  expect(messageLinkTarget('file://remote/share')).toBeNull()
})

it('does not treat model or version slugs as plain or inline-code file links', () => {
  for (const slug of [
    'codex/gpt-6.1-terra',
    'anthropic/claude-3.5-sonnet',
    'openai/gpt-4.1-mini',
    'node/v22.14.0',
    'en.json',
    'zh-CN.json'
  ]) {
    expect([...slug.matchAll(PLAIN_TEXT_LINK_RE)]).toHaveLength(0)
    expect(isInlineCodeFilePath(slug)).toBe(false)
  }

  for (const filePath of [
    'apps/desktop/src/App.tsx',
    'src/index.ts:42',
    'docs/STYLEGUIDE.md#L10'
  ]) {
    expect([...filePath.matchAll(PLAIN_TEXT_LINK_RE)]).toHaveLength(1)
    expect(isInlineCodeFilePath(filePath)).toBe(true)
  }
})

it('recognizes a bare thread link without consuming surrounding punctuation', () => {
  const href = 'cowoo-thread:project-id/thread-id'
  expect(
    Array.from(`Created: ${href}。`.matchAll(PLAIN_TEXT_LINK_RE), (match) => match[3])
  ).toEqual([href])
})
