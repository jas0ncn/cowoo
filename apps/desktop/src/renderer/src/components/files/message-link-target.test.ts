import { expect, it } from 'vitest'
import { isInlineCodeFilePath, messageLinkTarget, PLAIN_TEXT_LINK_RE } from './message-link-target'

it('routes web URLs and local file links including line references', () => {
  expect(messageLinkTarget('http://example.com')).toEqual({
    kind: 'web',
    url: 'http://example.com/'
  })
  expect(messageLinkTarget('https://example.com/a.html?x=1#top')).toEqual({
    kind: 'web',
    url: 'https://example.com/a.html?x=1#top'
  })
  expect(messageLinkTarget('http://localhost:3000/index.html')).toEqual({
    kind: 'web',
    url: 'http://localhost:3000/index.html'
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

it('preserves query and non-line hash on local HTML paths without breaking # in filenames or line anchors', () => {
  expect(messageLinkTarget('reports/gantt.html?mode=compact#q3')).toEqual({
    kind: 'file',
    path: 'reports/gantt.html',
    search: '?mode=compact',
    hash: '#q3'
  })
  expect(messageLinkTarget('reports/app.html#/tab/q3')).toEqual({
    kind: 'file',
    path: 'reports/app.html',
    hash: '#/tab/q3'
  })
  expect(messageLinkTarget('reports/报告 #1.html')).toEqual({
    kind: 'file',
    path: 'reports/报告 #1.html'
  })
  expect(messageLinkTarget('reports/报告 #1.html?a=1#q3')).toEqual({
    kind: 'file',
    path: 'reports/报告 #1.html',
    search: '?a=1',
    hash: '#q3'
  })
  expect(messageLinkTarget('file:///Users/me/report.html?mode=compact#section-2')).toEqual({
    kind: 'file',
    path: '/Users/me/report.html',
    search: '?mode=compact',
    hash: '#section-2'
  })
  expect(messageLinkTarget('file:///C:/repo/index.html?x=1#/tab/q3')).toEqual({
    kind: 'file',
    path: 'C:/repo/index.html',
    search: '?x=1',
    hash: '#/tab/q3'
  })
  expect(messageLinkTarget('reports/gantt.html:46')).toEqual({
    kind: 'file',
    path: 'reports/gantt.html',
    line: 46
  })
  expect(messageLinkTarget('reports/index.html#L10-L20')).toEqual({
    kind: 'file',
    path: 'reports/index.html',
    line: 10
  })
  expect(messageLinkTarget('./sample.html?mode=compact#q3', '/repo/docs/readme.md')).toEqual({
    kind: 'file',
    path: '/repo/docs/sample.html',
    search: '?mode=compact',
    hash: '#q3'
  })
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
    'docs/STYLEGUIDE.md#L10',
    'reports/gantt.html?mode=compact#q3',
    'reports/app.html#/tab/q3'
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
