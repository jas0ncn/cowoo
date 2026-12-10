import type { AgentSkillSummary } from '@cowoo/shared'

export interface SkillTriggerMatchInput {
  readonly skills: readonly AgentSkillSummary[]
  readonly messageText?: string
  readonly activePaths?: readonly string[]
}

export interface MatchedAgentSkill {
  readonly skill: AgentSkillSummary
  readonly matchedKeywords: readonly string[]
  readonly matchedPaths: readonly string[]
}

function normalizeRepoPath(rawPath: string): string {
  return rawPath
    .trim()
    .replaceAll('\\', '/')
    .replace(/^(?:\.\/|\/)+/, '')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '')
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function compileSegmentPattern(segment: string): string {
  let result = ''
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]!
    if (ch === '*') {
      result += '[^/]*'
    } else if (ch === '?') {
      result += '[^/]'
    } else {
      result += escapeRegExp(ch)
    }
  }
  return result
}

function compileSkillGlob(pattern: string): RegExp | null {
  const normalized = normalizeRepoPath(pattern)
  if (!normalized) return null

  const rawSegments = normalized.split('/')
  const segments = rawSegments.filter(
    (segment, index) => !(segment === '**' && rawSegments[index - 1] === '**')
  )

  if (segments.length === 1 && segments[0] === '**') {
    return /^.*$/
  }

  let regex = '^'
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]!
    if (segment === '**') {
      if (i === 0) {
        regex += '(?:[^/]+/)*'
      } else if (i === segments.length - 1) {
        regex += '/.*'
      } else {
        regex += '(?:/[^/]+)*'
      }
      continue
    }

    const needLeadingSlash = i > 0 && segments[i - 1] !== '**'
    const needSlashAfterLeadingDoubleStar = i > 0 && segments[i - 1] === '**' && i - 1 > 0
    if (needLeadingSlash || needSlashAfterLeadingDoubleStar) {
      regex += '/'
    }
    regex += compileSegmentPattern(segment)
  }
  regex += '$'

  return new RegExp(regex)
}

export function matchSkillPathGlob(pattern: string, targetPath: string): boolean {
  const regex = compileSkillGlob(pattern)
  if (!regex) return false
  const normalizedTarget = normalizeRepoPath(targetPath)
  if (!normalizedTarget) return false
  return regex.test(normalizedTarget)
}

export function matchAgentSkillTriggers(input: SkillTriggerMatchInput): MatchedAgentSkill[] {
  const normalizedMessage = input.messageText?.toLowerCase() ?? ''
  const normalizedPaths = (input.activePaths ?? [])
    .map(normalizeRepoPath)
    .filter((entry) => entry.length > 0)

  const matches: MatchedAgentSkill[] = []

  for (const skill of input.skills) {
    const triggers = skill.triggers
    if (!triggers) continue

    const matchedKeywords: string[] = []
    if (normalizedMessage && triggers.keywords?.length) {
      for (const keyword of triggers.keywords) {
        const trimmed = keyword.trim().toLowerCase()
        if (trimmed && normalizedMessage.includes(trimmed)) {
          matchedKeywords.push(keyword)
        }
      }
    }

    const matchedPaths: string[] = []
    if (normalizedPaths.length > 0 && triggers.paths?.length) {
      for (const pattern of triggers.paths) {
        const regex = compileSkillGlob(pattern)
        if (!regex) continue
        if (normalizedPaths.some((candidate) => regex.test(candidate))) {
          matchedPaths.push(pattern)
        }
      }
    }

    if (matchedKeywords.length > 0 || matchedPaths.length > 0) {
      matches.push({
        skill,
        matchedKeywords,
        matchedPaths
      })
    }
  }

  return matches
}

export function matchAgentSkillSlugs(input: SkillTriggerMatchInput): string[] {
  return matchAgentSkillTriggers(input).map((match) => match.skill.slug)
}
