export function buildPeerTurnPrompt(input: {
  readonly topic: string
  readonly participantNames: readonly string[]
  readonly fromName: string
  readonly content: string
}): string {
  return [
    `[Internal Discussion: "${input.topic}"]`,
    `Participants: ${input.participantNames.join(', ')}`,
    `Private peer message from ${input.fromName}:`,
    '',
    input.content,
    '',
    '---',
    'You are inside an active internal discussion.',
    '- Reply or bring in another teammate with `cowoo discussion send --to "<Agent Name>" "<message>"` (invisible to the user timeline).',
    '- Run `cowoo discussion read` if you need earlier peer messages from this discussion.',
    '- Use `send_message` ONLY when you need to ask the user a question or share an urgent update directly with the user.',
    '- Once the work is done and a conclusion is ready, any member may run `cowoo discussion close "<final summary>"` with the final user-facing summary.'
  ].join('\n')
}

export function buildPeerSteerPrompt(input: {
  readonly topic: string
  readonly participantNames: readonly string[]
  readonly fromName: string
  readonly content: string
}): string {
  return [
    `Incoming internal discussion message from ${input.fromName} (topic: "${input.topic}"; participants: ${input.participantNames.join(', ')}).`,
    'Apply corrections and additional context to the relevant task without a separate acknowledgment. Continue the discussion via `cowoo discussion send --to "<Agent Name>" "<message>"`; use send_message only for user-facing updates, and run `cowoo discussion close "<final summary>"` when the final summary is ready. Continue any outstanding work unless the new message replaces it.',
    '',
    input.content
  ].join('\n')
}

export function buildHeartbeatPrompt(input: {
  readonly topic: string
  readonly participantNames: readonly string[]
  readonly heartbeatNumber: number
  readonly maxHeartbeats: number
}): string {
  return [
    `[Discussion Heartbeat (${input.heartbeatNumber}/${input.maxHeartbeats}): "${input.topic}"]`,
    `Participants: ${input.participantNames.join(', ')}`,
    '',
    'All teammates in this open internal discussion have stopped and no peer messages are queued, yet the discussion is still open.',
    'Please run `cowoo discussion read` to review the latest peer messages and current progress, then either:',
    '1. Continue the discussion via `cowoo discussion send --to "<Agent Name>" "<message>"` if follow-up work is still needed,',
    '2. Ask the user for clarification or unblock via `send_message` if human input is needed, or',
    '3. Run `cowoo discussion close "<final summary>"` with the final user-facing summary if the task is complete.'
  ].join('\n')
}

export function buildWrapUpPrompt(input: {
  readonly topic: string
  readonly participantNames: readonly string[]
}): string {
  return [
    `[Discussion Wrap-Up Requested by User: "${input.topic}"]`,
    `Participants: ${input.participantNames.join(', ')}`,
    '',
    'The user asked to conclude this internal discussion now.',
    'Please run `cowoo discussion read` if needed to review recent peer messages, then immediately run `cowoo discussion close "<final summary>"` with a clear final summary for the user.'
  ].join('\n')
}
