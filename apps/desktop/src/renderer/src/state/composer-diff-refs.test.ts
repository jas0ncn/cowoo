import { afterEach, expect, it } from 'vitest'
import { useComposerDiffRefsStore } from './composer-diff-refs'

const state = useComposerDiffRefsStore.getState

afterEach(() => useComposerDiffRefsStore.setState({ pendingMessageJump: null }))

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
