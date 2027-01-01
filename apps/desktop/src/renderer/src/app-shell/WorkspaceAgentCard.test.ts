import type { Agent } from '@cowoo/shared'
import { DOMParser } from '@xmldom/xmldom'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { WorkspaceAgentCard } from './WorkspaceAgentCard'

vi.mock('@/components/avatar/AgentAvatar', () => ({ AgentAvatar: () => null }))
vi.mock('@/components/agents/EngineLabel', () => ({ EngineIcon: () => null }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function renderButtons(canSort: boolean) {
  const card = createElement(WorkspaceAgentCard, {
    agent: { id: 'agent', name: 'Agent', scopeSummary: '', engine: 'codex' } as Agent,
    canSort,
    isDraggingAny: false,
    onEdit: vi.fn(),
    onDirectChat: vi.fn()
  })
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, card))
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return Array.from(doc.getElementsByTagName('button')).map((button) => {
    const ancestors = []
    for (let node: Node | null = button; node && 'getAttribute' in node; node = node.parentNode)
      ancestors.push(node as Element)
    return {
      handle: button.getAttribute('data-agent-sort-handle') === 'true',
      ignored: ancestors.some((node) => node.getAttribute('data-agent-sort-ignore') === 'true'),
      row: ancestors
        .find((node) => node.hasAttribute('data-agent-sort-id'))
        ?.getAttribute('data-agent-sort-id')
    }
  })
}

const action = { handle: false, ignored: true, row: 'agent' }

it('keeps the trailing handle reachable by pointer sorting and row focus restoration', () => {
  expect(renderButtons(true)).toEqual([
    action,
    action,
    { handle: true, ignored: false, row: 'agent' }
  ])
})

it('keeps both actions without a reorder handle for a single agent', () => {
  expect(renderButtons(false)).toEqual([action, action])
})
