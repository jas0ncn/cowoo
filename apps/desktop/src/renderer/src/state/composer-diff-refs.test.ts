import { afterEach, expect, it } from 'vitest'
import { useComposerDiffRefsStore } from './composer-diff-refs'

const state = useComposerDiffRefsStore.getState

afterEach(() => useComposerDiffRefsStore.setState({ refsByDraft: {}, pendingMessageJump: null }))

it('consumes a timeline jump once and accepts another jump to the same message', () => {
  state().jumpToMessage('thread', 'message')
  const first = state().pendingMessageJump!
  expect(state().consumeMessageJump(first)).toBe(true)
  expect(state().pendingMessageJump).toBeNull()
  expect(state().consumeMessageJump(first)).toBe(false)

  state().jumpToMessage('thread', 'message')
  const second = state().pendingMessageJump!
  expect(state().consumeMessageJump(first)).toBe(false)
  expect(state().pendingMessageJump).toBe(second)
  expect(state().consumeMessageJump(second)).toBe(true)
})

it('deduplicates identical commit quotes while keeping commit and working quotes separate', () => {
  const baseRef = {
    id: 'ref-1',
    scope: 'line' as const,
    repoId: 'repo-1',
    repoName: 'cowoo',
    path: 'src/app.ts',
    section: 'staged' as const,
    side: 'new' as const,
    startLine: 10,
    endLine: 15,
    additions: 6,
    deletions: 0,
    snippet: '+line'
  }
  state().addDiffRef('thread-1', baseRef)
  state().addDiffRef('thread-1', {
    ...baseRef,
    id: 'ref-2',
    commitSha: '1234567890abcdef1234567890abcdef12345678',
    commitShortSha: '1234567'
  })
  state().addDiffRef('thread-1', {
    ...baseRef,
    id: 'ref-3',
    commitSha: '1234567890abcdef1234567890abcdef12345678',
    commitShortSha: '1234567'
  })

  const refs = state().refsByDraft['thread-1'] ?? []
  expect(refs).toHaveLength(2)
  expect(refs[0]?.id).toBe('ref-1')
  expect(refs[1]?.id).toBe('ref-2')
})
