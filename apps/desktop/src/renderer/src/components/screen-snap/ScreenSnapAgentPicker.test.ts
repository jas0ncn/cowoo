import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type {
  Agent,
  Project,
  ScreenSnapSessionState,
  ScreenSnapTarget,
  Thread
} from '@cowoo/shared'
import { ScreenSnapChatHeader } from './ScreenSnapChatHeader'
import { ScreenSnapComposer } from './ScreenSnapComposer'
import { findScreenSnapTarget, resolveDefaultScreenSnapTarget } from './resolve-snap-target'
import type { useScreenSnapThread } from './use-screen-snap-thread'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('./ScreenSnapStatusAvatar', () => ({ ScreenSnapStatusAvatar: () => null }))
vi.mock('./ScreenSnapCaptureChip', () => ({ ScreenSnapCaptureChip: () => null }))
vi.stubGlobal('window', { cowooDesktop: {} })

const project = { id: 'project', name: 'Workspace', managerAgentId: 'lead' } as Project
const lead = { id: 'lead', name: 'Lead' } as Agent
const threads = [
  { id: 'one', title: 'First group' },
  { id: 'two', title: 'Second group' },
  { id: 'direct', title: 'Private thread', directAgentId: lead.id }
] as Thread[]
const roster = [{ project, agents: [lead], threads }]
const direct = { kind: 'agent', projectId: project.id, agentId: lead.id } as const
const group = (threadId: string): ScreenSnapTarget => ({ ...direct, kind: 'thread', threadId })

function render(mode: 'picking' | 'locked' | 'chatting', target: ScreenSnapTarget) {
  const session = {
    roster,
    target,
    resolved: findScreenSnapTarget(target, roster),
    messages: []
  } as unknown as ReturnType<typeof useScreenSnapThread>
  const html = renderToStaticMarkup(
    mode === 'chatting'
      ? createElement(ScreenSnapChatHeader, {
          session,
          open: true,
          onOpen: vi.fn(),
          sending: false
        })
      : createElement(ScreenSnapComposer, {
          state: { mode } as ScreenSnapSessionState,
          session,
          sending: false,
          canSend: true,
          error: null,
          popover: 'targets',
          setPopover: vi.fn(),
          draft: 'Draft',
          setDraft: vi.fn(),
          input: { current: null },
          submit: vi.fn()
        })
  )
  const buttons = html.match(/<button\b.*?<\/button>/gs) ?? []
  const selected = buttons.filter((item) => item.includes('aria-pressed="true"'))
  expect(selected).toHaveLength(1)
  return {
    html,
    trigger: buttons.find((item) => item.includes('aria-expanded="true"')),
    selected: selected[0]
  }
}

it.each(['picking', 'locked', 'chatting'] as const)(
  'distinguishes direct and group destinations sharing one manager while %s',
  (mode) => {
    for (const [target, label] of [
      [direct, 'Lead'],
      [group('one'), 'First group'],
      [group('two'), 'Second group']
    ] as const) {
      const { html, trigger, selected } = render(mode, target)
      expect(trigger).toContain(`>${label}</span>`)
      expect(selected).toContain(`>${label}</span>`)
      expect(selected).toContain('lucide-check')
      if (mode === 'chatting') continue
      expect(html).toContain('>Draft</textarea>')
      expect(html).toContain(
        target.kind === 'thread'
          ? 'placeholder="screenSnap.askThread"'
          : 'placeholder="screenSnap.askAgent"'
      )
    }
  }
)

it('restores the selected group and resolves the same thread for sending', () => {
  const restored = resolveDefaultScreenSnapTarget(
    { lastTarget: group('two'), defaultTarget: direct },
    direct,
    roster
  )
  expect(findScreenSnapTarget(restored, roster)?.thread?.id).toBe('two')
  expect(render('picking', restored!).trigger).toContain('Second group')
})
