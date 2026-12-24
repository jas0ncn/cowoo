import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SECTION_ORDER = [
  ['feat', 'Features'],
  ['fix', 'Bug Fixes'],
  ['perf', 'Performance'],
  ['refactor', 'Refactors'],
  ['docs', 'Documentation'],
  ['style', 'Styling'],
  ['test', 'Tests'],
  ['chore', 'Chores'],
  ['other', 'Other Changes']
]

const CONVENTIONAL_RE = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/

export function parseConventionalCommit(subject) {
  const match = subject.trim().match(CONVENTIONAL_RE)
  if (!match) return null

  const [, type, scope, breaking, summary] = match
  return {
    type,
    scope: scope ?? null,
    breaking: breaking === '!',
    summary: summary.trim()
  }
}

export function bumpSemver(current, kindOrVersion) {
  const clean = current.replace(/^v/, '').trim()
  if (/^\d+\.\d+\.\d+$/.test(kindOrVersion.replace(/^v/, ''))) {
    return kindOrVersion.replace(/^v/, '')
  }
  const parts = clean.split('.').map(Number)
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    throw new Error(`Invalid current semver: "${current}"`)
  }
  const [major, minor, patch] = parts
  switch (kindOrVersion) {
    case 'major':
      return `${major + 1}.0.0`
    case 'minor':
      return `${major}.${minor + 1}.0`
    case 'patch':
      return `${major}.${minor}.${patch + 1}`
    default:
      throw new Error(`Invalid bump target "${kindOrVersion}". Use patch, minor, major, or x.y.z.`)
  }
}

export function formatChangelogSection({ version, date, previousTag, commits }) {
  const groups = new Map(SECTION_ORDER.map(([key]) => [key, []]))

  for (const commit of commits) {
    const subject = commit.subject.trim()
    if (!subject || /^chore\(release\):/i.test(subject)) continue
    const parsed = parseConventionalCommit(subject)
    const shortHash = commit.hash.slice(0, 7)
    if (parsed) {
      const { type, scope, summary } = parsed
      const bucket = groups.has(type) ? type : 'other'
      const prefix = scope ? `**${scope}:** ` : ''
      groups.get(bucket).push(`- ${prefix}${summary} (${shortHash})`)
    } else {
      groups.get('other').push(`- ${subject} (${shortHash})`)
    }
  }

  const lines = [`## [v${version}] - ${date}`]
  if (previousTag) {
    lines.push('', `Changes since \`${previousTag}\`:`)
  }

  let hasEntries = false
  for (const [key, title] of SECTION_ORDER) {
    const items = groups.get(key)
    if (!items || items.length === 0) continue
    hasEntries = true
    lines.push('', `### ${title}`, '', ...items)
  }

  if (!hasEntries) {
    lines.push('', '- Maintenance and internal updates.')
  }

  return lines.join('\n')
}

export function prependChangelogSection(changelogPath, sectionMarkdown) {
  const header = '# Changelog\n\nAll notable changes to Cowoo are documented in this file.'
  if (!existsSync(changelogPath)) {
    writeFileSync(changelogPath, `${header}\n\n${sectionMarkdown}\n`, 'utf8')
    return
  }
  const existing = readFileSync(changelogPath, 'utf8')
  const firstReleaseIdx = existing.search(/^## \[/m)
  if (firstReleaseIdx === -1) {
    const base = existing.trimEnd() || header
    writeFileSync(changelogPath, `${base}\n\n${sectionMarkdown}\n`, 'utf8')
    return
  }
  const prefix = existing.slice(0, firstReleaseIdx).trimEnd()
  const rest = existing.slice(firstReleaseIdx).trimStart()
  writeFileSync(changelogPath, `${prefix}\n\n${sectionMarkdown}\n\n${rest}`, 'utf8')
}

export function extractChangelogSection(changelogContent, tagName) {
  const normalized = tagName.startsWith('v') ? tagName : `v${tagName}`
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const headingRe = new RegExp(`^## \\[${escaped}\\][^\\n]*$`, 'm')
  const match = headingRe.exec(changelogContent)
  if (!match) return null

  const bodyStart = match.index + match[0].length
  const rest = changelogContent.slice(bodyStart)
  const nextHeading = rest.search(/^## \[/m)
  const body = (nextHeading === -1 ? rest : rest.slice(0, nextHeading)).trim()
  return body || null
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , tagArg, outArg] = process.argv
  if (tagArg) {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
    const content = readFileSync(resolve(repoRoot, 'CHANGELOG.md'), 'utf8')
    const notes = extractChangelogSection(content, tagArg) ?? ''
    if (outArg) {
      writeFileSync(resolve(process.cwd(), outArg), notes ? `${notes}\n` : '', 'utf8')
    } else {
      process.stdout.write(notes)
    }
  }
}
