import { THREAD_WORKSPACE_TREE_PREFIX } from '@cowoo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { MessageArtifactCards } from './MessageArtifactCards'

const getArtifacts = vi.hoisted(() => vi.fn())
vi.mock('@/state/thread-artifacts-store', () => ({ useThreadArtifactsStore: getArtifacts }))
vi.mock('@/state/ui-shell-store', () => ({ useUiShellStore: {} }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, fallback: string) => fallback })
}))

function render(paths: string[]) {
  getArtifacts.mockReturnValueOnce(
    paths.map((logicalPath) => ({
      id: logicalPath,
      logicalPath,
      displayPath: './' + logicalPath.split('/').slice(1).join('/'),
      fileName: logicalPath.split('/').at(-1),
      category: 'data',
      extension: '.json'
    }))
  )
  return renderToStaticMarkup(
    createElement(MessageArtifactCards, { threadId: 'thread', messageId: 'message' })
  )
}

it('keeps large historical messages bounded and counts only the hidden files', () => {
  const html = render(Array.from({ length: 500 }, (_, i) => 'repo/' + i + '/en.json'))
  expect(html.match(/<button /g)).toHaveLength(4)
  expect(html).toContain('>+497</button>')
  expect(html).not.toContain('repo/3/')
  expect(render([])).toBe('')
  expect(render(['a/1.json', 'a/2.json', 'a/3.json'])).not.toContain('>+')
})

it('distinguishes root and mount collisions, including duplicates beyond the cap', () => {
  const html = render([
    THREAD_WORKSPACE_TREE_PREFIX + '/report.json',
    'repo/report.json',
    'repo/apps/a/en.json',
    'repo/apps/b/en.json'
  ])
  expect(html).toContain('>./</span>')
  expect(html).toContain('>./repo/</span>')
  expect(html).toContain('>./repo/apps/a/</span>')
  expect(html).not.toContain(THREAD_WORKSPACE_TREE_PREFIX)
  expect(html).toContain('title="./repo/report.json"')
})
