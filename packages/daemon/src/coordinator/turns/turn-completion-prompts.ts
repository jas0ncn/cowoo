export function buildDiscussionCompletionCheckPrompt(input: {
  readonly topic: string
  readonly participantNames: readonly string[]
}): string {
  return [
    `[Internal Discussion Completion Check: "${input.topic}"]`,
    `Participants: ${input.participantNames.join(', ')}`,
    '',
    'Your previous discussion turn ended without sending a peer message (`cowoo discussion send`), calling `send_message`, or closing the discussion (`cowoo discussion close`).',
    'Plain assistant text is not delivered to the user or teammates. If you owe a response, publish it now: use `cowoo discussion send --to "<Agent Name>" "<message>"` for the discussion, `send_message` for the user, or `cowoo discussion close "<final summary>"` if the final summary is ready. Run `cowoo discussion read` if you need the latest context.',
    'If your previous work is complete and no message is needed, end this turn without calling any tool.'
  ].join('\n')
}

export function buildUserCompletionCheckPrompt(): string {
  return [
    '[Turn Completion Check]',
    '',
    'Your previous turn ended without calling `send_message`, sending a discussion peer message (`cowoo discussion send`), or closing the discussion (`cowoo discussion close`).',
    'Plain assistant text is not delivered to the user or teammates. If you owe the user a response, publish it now with `send_message`; if this thread has an active discussion, you may use `cowoo discussion send --to "<Agent Name>" "<message>"` for teammates or `cowoo discussion close "<final summary>"` for the final summary.',
    'If your previous work is complete and no message is needed, end this turn without calling any tool.'
  ].join('\n')
}
