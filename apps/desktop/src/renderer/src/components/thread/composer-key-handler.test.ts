import { expect, it, vi } from 'vitest'
import { handleComposerKeyDown, type ComposerKeyHandlerParams } from './composer-key-handler'

it('waits for session results on Enter and selects a resolved match without sending', () => {
  const preventDefault = vi.fn()
  const params: ComposerKeyHandlerParams = {
    editor: null,
    event: {
      key: 'Enter',
      nativeEvent: {},
      preventDefault
    } as unknown as ComposerKeyHandlerParams['event'],
    pickerOpen: true,
    sessionsPending: true,
    options: [],
    clampedIndex: 0,
    activeMentionStart: 0,
    setActiveMentionIndex: vi.fn(),
    setDismissedAtStart: vi.fn(),
    onSelectMention: vi.fn(),
    onSubmit: vi.fn()
  }
  handleComposerKeyDown(params)
  expect(preventDefault).toHaveBeenCalledOnce()
  expect(params.onSubmit).not.toHaveBeenCalled()
  const match = { kind: 'session', name: 'Design', path: 'cowoo:design' } as const
  handleComposerKeyDown({ ...params, sessionsPending: false, options: [match] })
  expect(params.onSelectMention).toHaveBeenCalledWith(match)
  expect(params.onSubmit).not.toHaveBeenCalled()
  handleComposerKeyDown({ ...params, sessionsPending: false })
  expect(params.onSubmit).toHaveBeenCalledOnce()
})
