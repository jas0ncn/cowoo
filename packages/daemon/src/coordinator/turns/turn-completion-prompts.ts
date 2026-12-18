export function buildDiscussionCompletionCheckPrompt(input: {
  readonly topic: string
  readonly participantNames: readonly string[]
}): string {
  return [
    `[Internal Discussion Completion Check: "${input.topic}"]`,
    `Participants: ${input.participantNames.join(', ')}`,
    '',
    'Your previous discussion turn ended without calling `send_to_peer`, `send_message`, or `close_discussion`.',
    'Plain assistant text is not delivered to the user or teammates. If you owe a response, publish it now: use `send_to_peer` for the discussion, `send_message` for the user, or `close_discussion` if the final summary is ready. Use `read_discussion` if you need the latest context.',
    'If your previous work is complete and no message is needed, end this turn without calling any tool.'
  ].join('\n')
}

export function buildUserCompletionCheckPrompt(): string {
  return [
    '[Turn Completion Check]',
    '',
    'Your previous turn ended without calling `send_message`, `send_to_peer`, or `close_discussion`.',
    'Plain assistant text is not delivered to the user or teammates. If you owe the user a response, publish it now with `send_message`; if this thread has an active discussion, you may use `send_to_peer` for teammates or `close_discussion` for the final summary.',
    'If your previous work is complete and no message is needed, end this turn without calling any tool.'
  ].join('\n')
}
