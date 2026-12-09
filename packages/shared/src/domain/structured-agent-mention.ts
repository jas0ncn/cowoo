import { agentMentionPattern } from './agent-mentions.js'
import { maskMarkdownCode } from './markdown-code.js'

export function formatStructuredAgentMention(name: string): string {
  return `<mention>@${name}</mention>`
}

export function structuredAgentMentions(
  text: string
): { name: string; index: number; length: number }[] {
  return Array.from(
    maskMarkdownCode(text).matchAll(/(?<!\\)<mention>@([^<>\r\n]+)<\/?mention>/g),
    (match) => ({ name: match[1]!, index: match.index, length: match[0].length })
  )
}

export function messageAgentMentions(text: string, agentNames: Iterable<string>) {
  const mentions = structuredAgentMentions(text)
  const pattern = agentMentionPattern(agentNames)
  if (!pattern) return mentions

  const plain = []
  let tagged = 0
  for (const match of maskMarkdownCode(text).matchAll(pattern)) {
    const index = match.index
    while (mentions[tagged] && index >= mentions[tagged]!.index + mentions[tagged]!.length) tagged++
    if (mentions[tagged] && index >= mentions[tagged]!.index) continue

    plain.push({ name: match[1]!, index, length: match[0].length })
  }

  return mentions.concat(plain).toSorted((a, b) => a.index - b.index)
}

export function displayStructuredAgentMentions(text: string): string {
  let end = 0
  let result = ''

  for (const { name, index, length } of structuredAgentMentions(text)) {
    result += `${text.slice(end, index)}@${name}`
    end = index + length
  }

  return result + text.slice(end)
}
