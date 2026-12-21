import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { AgentSwitchNoticeLine } from './AgentSwitchNoticeLine'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: string | Record<string, unknown>) => {
      if (key === 'agent.defaultModel') return 'Engine Default'
      return JSON.stringify({ key, ...(typeof options === 'object' ? options : {}) })
    }
  })
}))

it('renders a centered group engine notice and omits the agent name in direct chats', () => {
  const notice = {
    id: 'handoff-1',
    agentId: 'lead',
    agentName: 'Lead',
    turnId: 'turn-1',
    engineChanged: true,
    modelChanged: false,
    previousEngine: 'claude',
    previousEngineName: 'Claude Code',
    nextEngine: 'codex',
    nextEngineName: 'Codex'
  }
  const groupHtml = renderToStaticMarkup(
    createElement(AgentSwitchNoticeLine, { notice, isDirectChat: false })
  )
  expect(groupHtml).toContain('role="status"')
  expect(groupHtml).toContain('justify-center')
  expect(groupHtml).toContain('agentSwitch.engine')
  expect(groupHtml).toContain('Lead')
  expect(groupHtml).not.toContain('agentSwitch.engineDirect')

  const directHtml = renderToStaticMarkup(
    createElement(AgentSwitchNoticeLine, { notice, isDirectChat: true })
  )
  expect(directHtml).toContain('agentSwitch.engineDirect')
  expect(directHtml).not.toContain('"agent":"Lead"')
})

it('renders one combined notice and labels an unset model as the default', () => {
  const html = renderToStaticMarkup(
    createElement(AgentSwitchNoticeLine, {
      notice: {
        id: 'handoff-2',
        agentId: 'lead',
        agentName: 'Lead',
        turnId: 'turn-2',
        engineChanged: true,
        modelChanged: true,
        previousEngine: 'claude',
        previousEngineName: 'Claude Code',
        nextEngine: 'codex',
        nextEngineName: 'Codex',
        previousModel: 'sonnet',
        previousModelName: 'Sonnet',
        nextModel: null,
        nextModelName: null
      },
      isDirectChat: false
    })
  )
  expect(html).toContain('agentSwitch.engineAndModel')
  expect(html).toContain('Sonnet')
  expect(html).toContain('Engine Default')
  expect(html).not.toContain('agentSwitch.model')
})
