import {
  ConnectorProviderOverviewSchema,
  DaemonWsEventSchema,
  type DaemonRuntimeInfo,
  type TelegramBotSummary,
  type TelegramConnectorOverview,
  type TelegramGroupBinding,
  type Thread
} from '@cowoo/shared'
import { createElement, type MouseEvent, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { ProjectContextMenu } from '@/components/sidebar/ProjectContextMenu'
import { SidebarThreadItem } from '@/components/sidebar/SidebarThreadItem'
import type { ButtonProps } from '@/components/ui/button'
import { useConnectorsStore } from '@/state/connectors-store'
import {
  applyTelegramDaemonEvent,
  setTelegramDaemon,
  setTelegramDaemonLive
} from '@/state/telegram-connectors-store'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { TelegramThreadMenuItem } from './TelegramThreadMenuItem'
import { ThreadMoreMenuPopover } from './ThreadMoreMenuPopover'

vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: () => null }))
vi.mock('@/i18n/renderer-i18n', () => ({ setRendererUiLanguage: vi.fn() }))
vi.mock('@/state/sidebar-context', () => ({ currentSidebarKey: () => '' }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, fallback: string) => fallback })
}))
vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>()
  const bind = <State>(initialize: StateCreator<State>) => {
    const store = actual.createStore(initialize)
    // Read the client snapshot when rendering the menu in Node.
    const read = <Slice>(select: (state: State) => Slice) => select(store.getState())
    return Object.assign(read, store)
  }
  const create = <State>(initialize?: StateCreator<State>) => (initialize ? bind(initialize) : bind)
  return { ...actual, create }
})

const buttonProps = vi.fn<(props: ButtonProps) => void>()
vi.mock('@/components/ui/button', async (importOriginal) => {
  const { Button } = await importOriginal<typeof import('@/components/ui/button')>()
  return {
    Button: (props: ButtonProps) => {
      buttonProps(props)
      return createElement(Button, props)
    }
  }
})

type MenuItem = { children: ReactNode; onSelect(): void }
const menuItems: MenuItem[] = []
function passThrough({ children }: { children: ReactNode }) {
  return children
}

vi.mock('@/components/ui/popover', () => ({
  Popover: passThrough,
  PopoverTrigger: () => null,
  PopoverContent: passThrough
}))

vi.mock('radix-ui', async (importOriginal) => {
  return {
    ...(await importOriginal<typeof import('radix-ui')>()),
    ContextMenu: {
      Root: passThrough,
      Trigger: passThrough,
      Portal: passThrough,
      Content: passThrough,
      Separator: () => null,
      Item: (item: MenuItem) => {
        menuItems.push(item)
        return createElement('div', { role: 'menuitem' }, item.children)
      }
    }
  }
})

const daemon: DaemonRuntimeInfo = {
  pid: 1,
  host: '127.0.0.1',
  port: 41234,
  token: 'test-token',
  startedAt: 1,
  appVersion: '1.0.0'
}
const thread: Thread = {
  id: 'task-thread',
  projectId: 'project-a',
  title: 'Prepare a release',
  pinned: false,
  workspaceMode: 'local',
  worktrees: [],
  status: 'idle',
  createdAt: 1,
  updatedAt: 1
}
const wooBot: TelegramBotSummary = {
  id: 'woo-bot',
  telegramBotId: '1234',
  role: 'woo',
  agentId: null,
  defaultProjectId: null,
  username: 'WooBot',
  displayName: 'Woo Bot',
  enabled: true,
  canJoinGroups: true,
  privateChatEnabled: false,
  status: 'connected',
  issue: null
}
const binding: TelegramGroupBinding = {
  id: 'telegram-group',
  projectId: thread.projectId,
  chatId: '-100314',
  title: 'Release group',
  chatType: 'supergroup',
  isForum: true,
  revision: 1,
  fallbackAgentId: null,
  effectiveAgentId: null,
  needsFallbackAgent: false,
  bots: [{ botId: wooBot.id, enabled: true, membership: 'member' }],
  issue: null
}
const topicLink = { threadId: thread.id, bindingId: binding.id, url: 'https://t.me/c/314/5' }
const messageUrl = 'https://t.me/c/314/5/7'
const openExternalUrl = vi.fn()
const threadShareUrl =
  'https://t.me/share/url?url=cowoo%3A%2F%2Fthreads%2Ftask-thread&text=%2Fbind%40WooBot'

function receiveFeishuBinding(kind: 'standalone' | 'topic' | 'project') {
  const standalone = kind === 'standalone'
  useConnectorsStore.getState().applyOverview(
    ConnectorProviderOverviewSchema.parse({
      provider: 'feishu',
      enabled: true,
      settings: {},
      defaultBot: null,
      agentBots: [],
      allowlist: [],
      bindings: [
        {
          id: 'binding-1',
          provider: 'feishu',
          scope: standalone ? 'thread' : 'project',
          projectId: thread.projectId,
          threadId: standalone ? thread.id : null,
          externalChatId: 'oc_example',
          chatMode: standalone ? 'chat' : 'thread',
          groupName: 'Release',
          creatingBotId: 'feishu-bot',
          status: 'active',
          warning: null,
          createdAt: 1,
          updatedAt: 1
        }
      ],
      topicLinkedThreadIds: kind === 'topic' ? [thread.id] : []
    })
  )
}

function receiveOverview(patch: Partial<TelegramConnectorOverview> = {}) {
  applyTelegramDaemonEvent(
    DaemonWsEventSchema.parse({
      kind: 'telegram_connector_updated',
      overview: {
        provider: 'telegram',
        revision: 1,
        bots: [wooBot],
        owner: { userId: '42', username: null, displayName: 'Owner' },
        pairing: null,
        bindings: [],
        bindingRequests: [],
        joinRequests: [],
        grants: [],
        fullAccessRequests: [],
        ...patch
      }
    })
  )
}

function addTelegramMessage() {
  useThreadMessagesStore.setState({
    messagesByThread: {
      [thread.id]: [
        {
          id: 'message',
          threadId: thread.id,
          senderType: 'user',
          senderAgentId: null,
          targetAgentId: null,
          content: 'Prepare a release',
          origin: {
            provider: 'telegram',
            telegram: {
              botId: 'woo-bot',
              botUsername: 'WooBot',
              chatId: binding.chatId,
              chatTitle: binding.title,
              chatType: binding.chatType,
              messageId: '7',
              messageThreadId: '5',
              topic: 'topic',
              topicTitle: thread.title,
              bindingId: binding.id,
              bindingRevision: binding.revision,
              url: messageUrl
            }
          },
          steps: [],
          status: 'done',
          usage: null,
          createdAt: 2,
          completedAt: 2
        }
      ]
    }
  })
}

function renderAction(onSelect = vi.fn()) {
  buttonProps.mockClear()
  const html = renderToStaticMarkup(
    createElement(TelegramThreadMenuItem, { thread, isFeishuBound: false, onSelect })
  )
  const onClick = buttonProps.mock.lastCall?.[0].onClick
  if (!onClick) throw new Error('Expected a clickable Telegram menu item')
  return { html, click: () => onClick({} as MouseEvent<HTMLButtonElement>) }
}

function renderSidebarMenu(target: 'project' | 'thread', isArchived = false) {
  menuItems.length = 0
  const menu =
    target === 'project'
      ? createElement(ProjectContextMenu, {
          project: {
            id: thread.projectId,
            name: 'Project name',
            defaultWorkspaceMode: 'local',
            repos: [],
            createdAt: 1,
            updatedAt: 1
          },
          children: createElement('button')
        })
      : createElement(SidebarThreadItem, {
          thread: isArchived ? { ...thread, archivedAt: 2 } : thread,
          agentsById: new Map(),
          active: false
        })
  const html = renderToStaticMarkup(menu)
  const items = menuItems.slice()
  return {
    html,
    select(label: string) {
      const matches = items.filter((item) => renderToStaticMarkup(item.children).includes(label))
      expect(matches).toHaveLength(1)
      matches[0]!.onSelect()
    }
  }
}

function renderThreadMenu(entry: 'sidebar' | 'header') {
  if (entry === 'sidebar') return renderSidebarMenu('thread')
  buttonProps.mockClear()
  const html = renderToStaticMarkup(createElement(ThreadMoreMenuPopover, { thread }))
  const buttons = buttonProps.mock.calls.map(([props]) => props)
  return {
    html,
    select(label: string) {
      const matches = buttons.filter((item) => renderToStaticMarkup(item.children).includes(label))
      expect(matches).toHaveLength(1)
      matches[0]!.onClick!({} as MouseEvent<HTMLButtonElement>)
    }
  }
}

beforeEach(() => {
  setTelegramDaemon(daemon)
  setTelegramDaemonLive(daemon, true)
  useConnectorsStore.setState({ providers: {} })
  useThreadMessagesStore.setState({ messagesByThread: {} })
  useUiShellStore.getState().closeSettings()
  openExternalUrl.mockClear()
  vi.stubGlobal('window', { cowooDesktop: { openExternalUrl } })
})

afterEach(() => {
  setTelegramDaemon(null)
  vi.unstubAllGlobals()
})

it.each([
  { state: 'without a group binding', bindings: [] },
  {
    state: 'with an ordinary group binding',
    bindings: [{ ...binding, chatType: 'group', isForum: false }]
  },
  { state: 'with a binding in another project', bindings: [{ ...binding, projectId: 'project-b' }] }
] satisfies Array<{ state: string; bindings: TelegramGroupBinding[] }>)(
  'dismisses the menu and opens a share draft for the current thread $state',
  ({ bindings }) => {
    receiveOverview({ bindings, threadLinks: [{ ...topicLink, threadId: 'other-thread' }] })
    const onSelect = vi.fn(() => expect(openExternalUrl).not.toHaveBeenCalled())
    const { html, click } = renderAction(onSelect)

    expect(html).toContain('Connect Telegram</button>')
    click()
    expect(onSelect).toHaveBeenCalledOnce()
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(threadShareUrl)
    expect(useUiShellStore.getState().settingsOpen).toBe(false)
  }
)

it.each([
  ['the owner is unpaired', { owner: null }],
  ['the Woo Bot is missing', { bots: [] }],
  ['only an agent bot is connected', { bots: [{ ...wooBot, role: 'agent', agentId: 'agent-a' }] }],
  ['the Woo Bot is disabled', { bots: [{ ...wooBot, enabled: false, status: 'disabled' }] }],
  ['the Woo Bot is reconnecting', { bots: [{ ...wooBot, status: 'reconnecting' }] }]
] satisfies Array<[string, Partial<TelegramConnectorOverview>]>)(
  'opens project settings when %s',
  (_condition, overview) => {
    receiveOverview(overview)
    renderAction().click()
    expect(useUiShellStore.getState()).toMatchObject({
      settingsOpen: true,
      settingsSection: 'connectors',
      telegramSettingsTarget: { kind: 'project', projectId: thread.projectId }
    })
    expect(openExternalUrl).not.toHaveBeenCalled()
  }
)

it.each([
  ['ordinary group', 'https://t.me/release_group'],
  ['General topic', 'https://t.me/c/314/1'],
  ['named topic', topicLink.url]
])('opens a newly linked %s from the overview before any messages arrive', (_scope, url) => {
  receiveOverview()
  expect(renderAction().html).toContain('Connect Telegram</button>')

  receiveOverview({ revision: 2, threadLinks: [{ ...topicLink, url }] })
  const { html, click } = renderAction()
  expect(html).toContain('Open Telegram')
  click()
  expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(url)
  expect(useUiShellStore.getState().settingsOpen).toBe(false)
})

describe.each(['sidebar', 'header'] as const)('%s thread menu', (entry) => {
  it.each(['standalone', 'topic'] as const)(
    'omits Connect Telegram for a Feishu %s link',
    (kind) => {
      receiveOverview()
      receiveFeishuBinding(kind)
      expect(renderThreadMenu(entry).html).not.toContain('Connect Telegram')
    }
  )

  it('allows a thread outside the linked topics of its Feishu project', () => {
    receiveOverview()
    receiveFeishuBinding('project')
    renderThreadMenu(entry).select('Connect Telegram')
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(threadShareUrl)
  })

  it.each([true, false])('drops a removed thread link (cached message = %s)', (cached) => {
    if (cached) addTelegramMessage()
    receiveOverview({ bindings: [binding], threadLinks: [topicLink] })
    const menu = renderThreadMenu(entry)
    menu.select('Open Telegram')
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(topicLink.url)
    openExternalUrl.mockClear()

    receiveOverview({ revision: 2, bindings: [binding], threadLinks: [] })
    menu.select('Open Telegram')
    expect(openExternalUrl).not.toHaveBeenCalled()
    const updated = renderThreadMenu(entry)
    expect(updated.html).not.toContain('Open Telegram')
    updated.select('Connect Telegram')
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(threadShareUrl)
  })

  it.each([
    ['a legacy snapshot', { bindings: [binding] }],
    ['a newer binding revision', { bindings: [{ ...binding, revision: 2 }], threadLinks: [] }],
    [
      'an unavailable group',
      {
        bindings: [{ ...binding, issue: { code: 'group_unavailable', message: 'Group moved.' } }],
        threadLinks: []
      }
    ],
    [
      'a link for a different thread',
      { bindings: [binding], threadLinks: [{ ...topicLink, threadId: 'other-thread' }] }
    ]
  ] satisfies Array<[string, Partial<TelegramConnectorOverview>]>)(
    'ignores the cached message URL for %s',
    (_condition, overview) => {
      addTelegramMessage()
      receiveOverview(overview)
      const menu = renderThreadMenu(entry)
      expect(menu.html).not.toContain('Open Telegram')
      menu.select('Connect Telegram')
      expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(threadShareUrl)
    }
  )

  it('uses the current URL when a link changes while the menu is open', () => {
    addTelegramMessage()
    receiveOverview({ bindings: [binding], threadLinks: [topicLink] })
    const menu = renderThreadMenu(entry)
    const url = 'https://t.me/release_group/5'
    receiveOverview({ revision: 2, bindings: [binding], threadLinks: [{ ...topicLink, url }] })
    menu.select('Open Telegram')
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(url)
  })

  it.each([topicLink.url, null])('preserves an existing Telegram action with URL %s', (url) => {
    addTelegramMessage()
    receiveFeishuBinding('standalone')
    receiveOverview({ bindings: [binding], threadLinks: [{ ...topicLink, url }] })
    const menu = renderThreadMenu(entry)
    expect(menu.html).not.toContain('Connect Telegram')
    menu.select('Open Telegram')
    if (url) {
      expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(url)
    } else {
      expect(openExternalUrl).not.toHaveBeenCalled()
      expect(useUiShellStore.getState().telegramSettingsTarget).toEqual({
        kind: 'project',
        projectId: thread.projectId
      })
    }
  })

  it('does not launch an old connect action after a Feishu link arrives', () => {
    receiveOverview()
    const menu = renderThreadMenu(entry)
    receiveFeishuBinding('topic')
    menu.select('Connect Telegram')
    expect(openExternalUrl).not.toHaveBeenCalled()
  })
})

it.each([
  {
    kind: 'project',
    id: thread.projectId,
    url: 'cowoo://projects/project-a',
    text: '/bind@WooBot project:project-a'
  },
  { kind: 'thread', id: thread.id, url: 'cowoo://threads/task-thread', text: '/bind@WooBot' }
] as const)(
  'shares the clicked $kind with the native app and falls back to the same HTTPS draft',
  async ({ kind, id, url, text }) => {
    receiveOverview()
    const tryOpenTelegramBind = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    vi.stubGlobal('window', { cowooDesktop: { tryOpenTelegramBind, openExternalUrl } })
    const menu = renderSidebarMenu(kind)
    expect(menu.html).not.toContain('Manage Telegram')
    menu.select('Connect Telegram')
    await vi.waitFor(() =>
      expect(tryOpenTelegramBind).toHaveBeenCalledExactlyOnceWith({
        kind,
        id,
        bot: wooBot.username
      })
    )
    expect(openExternalUrl).not.toHaveBeenCalled()
    menu.select('Connect Telegram')
    await vi.waitFor(() =>
      expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(
        `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`
      )
    )
    expect(useUiShellStore.getState().settingsOpen).toBe(false)
  }
)

it('keeps project management separate from sharing another group or topic', () => {
  receiveOverview({ bindings: [binding] })
  const menu = renderSidebarMenu('project')
  menu.select('Connect Telegram')
  expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(
    'https://t.me/share/url?url=cowoo%3A%2F%2Fprojects%2Fproject-a&text=%2Fbind%40WooBot%20project%3Aproject-a'
  )
  menu.select('Manage Telegram')
  expect(openExternalUrl).toHaveBeenCalledOnce()
  expect(useUiShellStore.getState().telegramSettingsTarget).toEqual({
    kind: 'project',
    projectId: thread.projectId
  })
})

it('switches the sidebar thread to Open Telegram as soon as the topic binding arrives', () => {
  receiveOverview()
  expect(renderSidebarMenu('thread').html).toContain('Connect Telegram')
  receiveOverview({ revision: 2, bindings: [binding], threadLinks: [topicLink] })
  const menu = renderSidebarMenu('thread')
  expect(menu.html).not.toContain('Connect Telegram')
  menu.select('Open Telegram')
  expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(topicLink.url)
  expect(renderSidebarMenu('thread', true).html).not.toContain('Telegram')
})

it.each(['project', 'thread'] as const)(
  'opens the corresponding project settings for an unpaired %s',
  (kind) => {
    receiveOverview({ owner: null })
    renderSidebarMenu(kind).select('Connect Telegram')
    expect(openExternalUrl).not.toHaveBeenCalled()
    expect(useUiShellStore.getState()).toMatchObject({
      settingsOpen: true,
      settingsSection: 'connectors',
      telegramSettingsTarget: { kind: 'project', projectId: thread.projectId }
    })
  }
)
