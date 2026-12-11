import { maskMarkdownCode } from '@cowoo/shared'

const EN_CORRECTION_PATTERNS = [
  /^(?:no|nope|actually)[,，!.\s]/i,
  /\b(?:wrong|incorrect|mistake|regression)\b/i,
  /\bnot right\b/i,
  /\bthat(?:'s| is) not\b/i,
  /\bshould(?:n't| not) be\b/i,
  /\bsupposed to be\b/i,
  /\b(?:didn't|doesn't|does not) work\b/i,
  /\bnot working\b/i,
  /\bstill (?:failing|broken|fails|erroring)\b/i,
  /\byou (?:missed|forgot|overlooked)\b/i,
  /\binstead of\b/i,
  /\b(?:don't|do not|stop) (?:do|use|add|change|edit|touch)\b/i,
  /\bplease (?:fix|revert|undo)\b/i
]

const ZH_CORRECTION_REGEX =
  /不对|错了|搞错了|弄错了|不是这样|不是这个|不是我想要|不是我要|漏了|忘了|别这么|不要这么|不要用|不应该|应该用|应该是|改一下|改成|重做|还是报错|还是失败|没生效|没修好|修错了|写错了/

export function detectChatCorrectionSignal(text: string): boolean {
  const masked = maskMarkdownCode(text).trim()
  if (!masked) return false
  if (/^\/(?:learn|distill)\b/i.test(masked)) return false
  if (ZH_CORRECTION_REGEX.test(masked)) return true
  return EN_CORRECTION_PATTERNS.some((pattern) => pattern.test(masked))
}
