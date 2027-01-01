import type { PendingApprovalInteraction } from '@cowoo/shared'
import { createInstance } from 'i18next'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { expect, it, vi } from 'vitest'
import en from '../../../../shared/i18n/locales/en.json'
import zhCn from '../../../../shared/i18n/locales/zh-CN.json'
import zhTw from '../../../../shared/i18n/locales/zh-TW.json'
import { ApprovalInteractionCard } from './ApprovalInteractionCard'

const interaction: PendingApprovalInteraction = {
  kind: 'approval',
  requestId: 'request',
  threadId: 'thread',
  messageId: 'message',
  agentId: 'agent',
  createdAt: 1,
  title: 'Run project tests',
  action: 'run command',
  options: [{ id: 'allow-session', kind: 'allow_session', label: 'Allow session' }]
}

it.each([
  { locale: 'en', catalog: en, label: 'Allow for this task' },
  { locale: 'zh-CN', catalog: zhCn, label: '仅在此任务中允许' },
  { locale: 'zh-TW', catalog: zhTw, label: '僅在此任務中允許' }
])('shows the task-scoped permission label in $locale', async ({ locale, catalog, label }) => {
  const i18n = createInstance()
  await i18n.init({ lng: locale, resources: { [locale]: { translation: catalog } } })
  const html = renderToStaticMarkup(
    createElement(
      I18nextProvider,
      { i18n },
      createElement(ApprovalInteractionCard, { interaction, busy: false, onRespond: vi.fn() })
    )
  )
  expect(html).toContain(`${label}</button>`)
})
