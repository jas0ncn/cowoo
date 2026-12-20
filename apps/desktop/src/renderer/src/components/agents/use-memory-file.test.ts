import { beforeEach, expect, it, vi } from 'vitest'

const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  index: 0,
  effects: [] as Array<() => unknown>,
  fetch: vi.fn()
}))

vi.mock('react', () => ({
  useState: (initial: unknown) => {
    const index = hooks.index++
    if (!(index in hooks.slots)) hooks.slots[index] = initial
    return [
      hooks.slots[index],
      (value: unknown) => {
        hooks.slots[index] = value
      }
    ]
  },
  useRef: (initial: unknown) => {
    const index = hooks.index++
    if (!(index in hooks.slots)) hooks.slots[index] = { current: initial }
    return hooks.slots[index]
  },
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => unknown) => {
    hooks.effects.push(effect)
  }
}))
vi.mock('@/lib/daemon-client', () => ({ daemonFetch: hooks.fetch }))
vi.mock('@/state/workspace-store', () => ({
  useWorkspaceStore: (selector: (state: unknown) => unknown) =>
    selector({ daemon: { host: '127.0.0.1', port: 1, token: 'test' } })
}))

import { useMemoryFile } from './use-memory-file'

function render() {
  hooks.index = 0
  hooks.effects = []
  return useMemoryFile('agent')
}

beforeEach(() => {
  hooks.slots = []
  hooks.fetch.mockReset()
})

it('loads and saves the selected topic even when its response arrives before a render', async () => {
  hooks.fetch.mockImplementation(async (_daemon, path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return { ok: true }
    if (path.endsWith('/entries/index')) return { revision: 1, content: 'Index', topics: ['topic'] }
    return { revision: 3, content: 'Topic content' }
  })
  render()
  hooks.effects[0]?.()
  await vi.waitFor(() => expect(hooks.fetch).toHaveBeenCalledTimes(1))
  await Promise.resolve()
  const index = render()
  expect(index.draft).toBe('Index')
  await index.select('topic')
  const topic = render()
  expect(topic.file).toBe('topic')
  expect(topic.draft).toBe('Topic content')
  expect(topic.canEdit).toBe(true)
  topic.edit('Updated topic')
  const edited = render()
  await edited.select('MEMORY.md')
  expect(hooks.fetch).toHaveBeenCalledWith(
    expect.anything(),
    '/api/owner/agents/agent/memories/edit',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ key: 'topic', content: 'Updated topic', expectedRevision: 3 })
    })
  )
  expect(render().draft).toBe('Index')
})

it('keeps the current draft when saving fails during a file switch', async () => {
  hooks.fetch.mockImplementation(async (_daemon, path: string, init?: RequestInit) => {
    if (init?.method === 'POST') throw new Error('disk full')
    if (path.endsWith('/entries/index')) return { revision: 1, content: 'Index', topics: ['topic'] }
    return { revision: 3, content: 'Topic content' }
  })
  render()
  hooks.effects[0]?.()
  await Promise.resolve()
  await Promise.resolve()
  render().edit('Unsaved edit')
  await render().select('topic')
  const current = render()
  expect(current.file).toBe('MEMORY.md')
  expect(current.draft).toBe('Unsaved edit')
  expect(current.status).toBe('error')
  expect(current.error).toContain('disk full')
})

it('treats missing structured topics as empty and creates them lazily on save', async () => {
  hooks.fetch.mockImplementation(async (_daemon, path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return { ok: true }
    if (path.endsWith('/entries/index'))
      return { revision: 1, content: 'Line 1\nLine 2', topics: [] }
    return { content: null, revision: null }
  })
  render()
  hooks.effects[0]?.()
  await vi.waitFor(() => expect(hooks.fetch).toHaveBeenCalledTimes(1))
  await Promise.resolve()
  const index = render()
  expect(index.indexLineCount).toBe(2)
  await index.select('pitfalls')
  const pitfalls = render()
  expect(pitfalls.file).toBe('pitfalls')
  expect(pitfalls.draft).toBe('')
  expect(pitfalls.canEdit).toBe(true)
  expect(pitfalls.indexLineCount).toBe(2)
  pitfalls.edit('Avoid raw SQL')
  await render().select('MEMORY.md')
  expect(hooks.fetch).toHaveBeenCalledWith(
    expect.anything(),
    '/api/owner/agents/agent/memories/edit',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ key: 'pitfalls', content: 'Avoid raw SQL', expectedRevision: null })
    })
  )
})

it('preserves a stale draft and retries only with an explicitly refreshed revision', async () => {
  hooks.fetch
    .mockResolvedValueOnce({ revision: 1, content: 'old', topics: [] })
    .mockRejectedValueOnce({ status: 409 })
    .mockResolvedValueOnce({ revision: 2, content: 'concurrent' })
    .mockResolvedValueOnce({ revision: 3, content: 'draft' })
  render()
  hooks.effects[0]?.()
  await vi.waitFor(() => expect(render().draft).toBe('old'))
  render().edit('draft')
  await render().select('topic')
  expect(render()).toMatchObject({ status: 'conflict', draft: 'draft' })
  await render().overwrite()
  expect(JSON.parse(hooks.fetch.mock.calls.at(-1)![2].body)).toEqual({
    key: 'index',
    content: 'draft',
    expectedRevision: 2
  })
  expect(render().status).toBe('saved')
})
