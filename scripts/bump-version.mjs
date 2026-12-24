import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  bumpSemver,
  formatChangelogSection,
  prependChangelogSection
} from './release-changelog.mjs'
import {
  collectReleaseContext,
  releaseNotesPath,
  summarizeReleaseNotes,
  writeReleaseNotesFile
} from './summarize-release-notes.mjs'

const VERSION_FILES = [
  'package.json',
  'apps/desktop/package.json',
  'packages/daemon/package.json',
  'packages/cli/package.json',
  'packages/connector/package.json',
  'packages/agent-engine/package.json',
  'packages/shared/package.json'
]

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
}

function parseArgs(argv) {
  let target = 'patch'
  let push = false
  let dryRun = false
  for (const arg of argv) {
    if (arg === '--push') push = true
    else if (arg === '--dry-run') dryRun = true
    else if (!arg.startsWith('-')) target = arg
  }
  return { target, push, dryRun }
}

function main() {
  const { target, push, dryRun } = parseArgs(process.argv.slice(2))
  const status = git(['status', '--porcelain'])
  if (status && !dryRun) {
    throw new Error('Working tree is not clean. Commit or stash changes before bumping.')
  }

  const tagsRaw = git(['tag', '-l', 'v*', '--sort=-v:refname'])
  const previousTag = tagsRaw ? tagsRaw.split('\n')[0].trim() : ''
  const desktopPkg = JSON.parse(readFileSync(resolve('apps/desktop/package.json'), 'utf8'))
  const baseVersion = previousTag ? previousTag.replace(/^v/, '') : desktopPkg.version
  const nextVersion = bumpSemver(baseVersion, target)
  const nextTag = `v${nextVersion}`

  const existingTag = git(['tag', '-l', nextTag])
  if (existingTag) {
    throw new Error(`Tag ${nextTag} already exists.`)
  }

  const repoRoot = process.cwd()
  const { commits, diffSummary } = collectReleaseContext({ repoRoot, previousTag, head: 'HEAD' })

  const date = new Date().toISOString().slice(0, 10)
  const section = formatChangelogSection({
    version: nextVersion,
    date,
    previousTag: previousTag || null,
    commits
  })

  const nextNotesPath = releaseNotesPath(nextVersion)
  const summary = summarizeReleaseNotes({
    version: nextVersion,
    previousTag: previousTag || null,
    commits,
    diffSummary,
    repoRoot,
    engine: process.env.COWOO_RELEASE_SUMMARY_ENGINE || 'auto'
  })
  if (summary.source === 'fallback' && summary.failures.length) {
    process.stderr.write(`Release notes fallback: ${summary.failures.join('; ')}\n`)
  }

  if (dryRun) {
    process.stdout.write(
      `[dry-run] ${baseVersion} -> ${nextVersion} (${nextTag})\n\n${section}\n\n` +
        `Release notes (${summary.source}) -> ${nextNotesPath}:\n` +
        `${JSON.stringify(summary.releaseNotes, null, 2)}\n`
    )
    return
  }

  for (const relPath of VERSION_FILES) {
    const absPath = resolve(relPath)
    const pkg = JSON.parse(readFileSync(absPath, 'utf8'))
    pkg.version = nextVersion
    writeFileSync(absPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')
  }

  prependChangelogSection(resolve('CHANGELOG.md'), section)
  const notesPath = writeReleaseNotesFile(repoRoot, nextVersion, summary.releaseNotes)

  git(['add', 'CHANGELOG.md', notesPath, ...VERSION_FILES])
  git(['commit', '-m', `chore(release): ${nextTag}`])
  git(['tag', '-a', nextTag, '-m', nextTag])

  process.stdout.write(
    `Created release commit and tag ${nextTag} (${commits.length} commits, release notes: ${summary.source}).\n`
  )
  if (push) {
    git(['push', 'origin', 'HEAD', nextTag])
    process.stdout.write(`Pushed HEAD and tag ${nextTag} to origin.\n`)
  } else {
    process.stdout.write(`Run "git push origin main --follow-tags" to publish ${nextTag}.\n`)
  }
}

main()
