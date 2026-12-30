export function agentMentionPattern(names: Iterable<string>): RegExp | null {
  const alternatives = [
    ...new Set(Array.from(names).flatMap((name) => [name.normalize('NFC'), name.normalize('NFD')]))
  ]
    .toSorted((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!alternatives.length) return null
  return new RegExp(
    String.raw`(?<![A-Za-z0-9._+\-@])@(${alternatives.join('|')})(?=\s|$|[.,!?;:)。，、：；！？）「」『』“”‘’【】《》…]|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}])`,
    'giu'
  )
}

export function containsAgentMention(text: string, agentName: string): boolean {
  const pattern = agentMentionPattern([agentName])
  return pattern ? pattern.test(text.normalize('NFC')) : false
}
