import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { extractChangelogSection } from '../../../scripts/release-changelog.mjs'

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const changelog = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8')
const notesFolder = new URL('../build/', import.meta.url)
mkdirSync(notesFolder, { recursive: true })
writeFileSync(
  new URL('update-release-notes.md', notesFolder),
  extractChangelogSection(changelog, `v${version}`) ?? ''
)

const cli = fileURLToPath(import.meta.resolve('electron-builder/cli.js'))
const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
