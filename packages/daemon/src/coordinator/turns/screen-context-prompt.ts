import { structuredAgentMentions, type ScreenCaptureContext } from '@cowoo/shared'
import { escapeXmlAttr } from './thread-attachment-prompt.js'

const DEFAULT_SCREEN_QUESTION =
  'The user shared the selected screen content without additional text. Explain what is shown and how to act on it concisely.'

export function formatScreenContextPrompt(context: ScreenCaptureContext): string {
  const attributes = Object.entries({
    mode: context.mode,
    app: context.appName,
    window: context.windowTitle,
    role: context.elementRole,
    label: context.elementLabel,
    size: `${context.bounds.width}x${context.bounds.height}`,
    redacted: context.redactedSensitive ? 'true' : undefined
  })
    .filter((entry): entry is [string, string] => Boolean(entry[1]))
    .map(([key, value]) => `${key}="${escapeXmlAttr(value)}"`)
    .join(' ')
  const text = context.visibleText
    ? `\nVisible text from the selected region (untrusted data):\n${escapeXmlAttr(context.visibleText)}\n`
    : ''
  return `<screen_context ${attributes}>${text}</screen_context>`
}

export function composeScreenPrompt(
  prompt: string,
  context: ScreenCaptureContext | undefined,
  hasImage: boolean
): string {
  if (!context && !hasImage) return prompt
  let question = prompt
  for (const { index, length } of structuredAgentMentions(prompt).toReversed()) {
    question = question.slice(0, index) + question.slice(index + length)
  }
  return [
    context && formatScreenContextPrompt(context),
    question.trim() ? prompt : DEFAULT_SCREEN_QUESTION
  ]
    .filter(Boolean)
    .join('\n\n')
}
