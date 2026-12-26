import type { GeneralProfileMemory } from './user-profile-sources.js'

// Count each note once so a pasted document cannot outweigh several short preferences.
function languageHint(text: string) {
  const prose = text.replace(/```[\s\S]*?```|`[^`]*`|https?:\/\/\S+/gu, ' ')
  const latinWords = prose.match(/\p{Script=Latin}+/gu)?.length ?? 0
  const han = prose.match(/\p{Script=Han}/gu)?.length ?? 0
  const kana = prose.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0
  const hangul = prose.match(/\p{Script=Hangul}/gu)?.length ?? 0
  const thai = prose.match(/\p{Script=Thai}/gu)?.length ?? 0
  if (kana && kana + han > latinWords) return 'Japanese'
  if (hangul > latinWords) return 'Korean'
  if (thai > latinWords) return 'Thai'
  if (han >= 2 && han > latinWords) return 'Chinese'
  return null
}

export function profileLanguage(memories: readonly Pick<GeneralProfileMemory, 'content'>[]) {
  const votes = new Map<string, number>()
  for (const { content } of memories) {
    const language = languageHint(content)
    if (!language) continue
    const count = (votes.get(language) ?? 0) + 1
    if (count > memories.length / 2) return language
    votes.set(language, count)
  }
  // Shared scripts do not identify a language. Let the model use the evidence itself.
  return null
}
