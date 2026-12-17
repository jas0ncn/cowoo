import type {
  DaemonRuntimeInfo,
  Message,
  ScreenSnapBridge,
  ScreenSnapFocus,
  Thread
} from '@cowoo/shared'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { ensureThreadHistory, setHistoryConnection } from '@/state/thread-history-cache'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { bindScreenSnapNavigation } from './screen-snap-navigation'

vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
  vi.stubGlobal('window', { localStorage, cowooDesktop: {} })
})

afterAll(() => vi.unstubAllGlobals())

const daemon = { host: '127.0.0.1', port: 4000, token: 'test' } as DaemonRuntimeInfo
const target = { projectId: 'project', threadId: 'direct', directAgentId: 'lead' }
const thread = {
  id: target.threadId,
  projectId: target.projectId,
  directAgentId: target.directAgentId
} as Thread
const question: Message = {
  id: 'user',
  threadId: thread.id,
  senderType: 'user',
  senderAgentId: null,
  targetAgentId: 'lead',
  screenContext: { mode: 'element', appName: 'Notes', bounds: { width: 80, height: 60 } },
  content: 'What does this say?',
  status: 'done',
  createdAt: 1,
  completedAt: 1,
  steps: [],
  usage: null
}
const reply: Message = {
  ...question,
  screenContext: undefined,
  id: 'reply',
  senderType: 'agent',
  senderAgentId: 'lead',
  targetAgentId: null,
  replyToMessageId: question.id,
  content: 'New answer',
  createdAt: 2,
  completedAt: 2
}
const history = () => useThreadMessagesStore.getState().messagesByThread[thread.id]
const jump = () => useComposerDiffRefsStore.getState().pendingMessageJump
const page = (messages: Message[]) => Response.json({ messages })
const request = vi.fn<typeof fetch>()
let silent: (focus: ScreenSnapFocus) => void
let focus: typeof silent
let read: Parameters<ScreenSnapBridge['onThreadRead']>[0]
let unsubscribe: () => void

beforeEach(async () => {
  vi.stubGlobal('fetch', request)
  useWorkspaceStore.setState({
    daemon,
    bootstrapped: true,
    activeThreadId: thread.id,
    activeProjectId: thread.projectId,
    threadsByProject: { project: [thread] }
  })
  setHistoryConnection(daemon, true)
  request.mockResolvedValueOnce(page([]))
  await ensureThreadHistory(daemon, thread.id)
  request.mockClear()
  unsubscribe = bindScreenSnapNavigation({
    onSyncThreadSilent: (listener) => {
      silent = listener
      return vi.fn()
    },
    onFocusThread: (listener) => {
      focus = listener
      return vi.fn()
    },
    onThreadRead: (listener) => {
      read = listener
      return vi.fn()
    }
  })
})

afterEach(() => {
  unsubscribe()
  setHistoryConnection(daemon, false)
  useThreadMessagesStore.setState(useThreadMessagesStore.getInitialState())
  useComposerDiffRefsStore.setState({ pendingMessageJump: null })
  request.mockReset()
})

it.each(['silent', 'focus'])(
  'refreshes a warm direct chat before the %s jump even without socket events',
  async (event) => {
    const response = Promise.withResolvers<Response>()
    request.mockReturnValueOnce(response.promise)
    const navigate = event === 'silent' ? silent : focus
    navigate(target)
    expect(jump()).toBeNull()
    response.resolve(page([question, reply]))
    await vi.waitFor(() => expect(jump()).toEqual({ threadId: thread.id, messageId: null }))
    expect(history()).toEqual([question, reply])
    await ensureThreadHistory(daemon, thread.id)
    expect(request).toHaveBeenCalledTimes(1)
  }
)

it('repairs a missing panel reply without reloading already synced read receipts', async () => {
  request.mockResolvedValueOnce(page([question, reply]))
  const receipt = { threadId: thread.id, messageId: reply.id, at: 2 }
  read(receipt)
  read(receipt)
  await vi.waitFor(() => expect(history()).toEqual([question, reply]))
  read(receipt)
  expect(request).toHaveBeenCalledTimes(1)
  expect(jump()).toBeNull()
})

it('keeps a late refresh from jumping after the user switches conversations', async () => {
  const response = Promise.withResolvers<Response>()
  request.mockReturnValueOnce(response.promise)
  silent(target)
  useWorkspaceStore.getState().selectThread(thread.projectId, 'another')
  response.resolve(page([question]))
  await ensureThreadHistory(daemon, thread.id)
  expect(jump()).toBeNull()
  expect(useWorkspaceStore.getState().activeThreadId).toBe('another')
})

it('defers only the latest handoff until the recreated main window restores its workspace', async () => {
  useWorkspaceStore.setState({ bootstrapped: false, activeThreadId: null })
  request.mockResolvedValueOnce(page([question]))
  silent({ projectId: thread.projectId, threadId: 'older' })
  focus(target)
  expect(request).not.toHaveBeenCalled()
  useWorkspaceStore.setState({ bootstrapped: true })
  await ensureThreadHistory(daemon, thread.id)
  expect(useWorkspaceStore.getState().activeThreadId).toBe(thread.id)
  expect(history()).toEqual([question])
  expect(request).toHaveBeenCalledTimes(1)
})
