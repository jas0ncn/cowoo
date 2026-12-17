import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { extractChangelogSection } from '../../../scripts/release-changelog.mjs'

const packageFile = new URL('../package.json', import.meta.url)
const { version } = JSON.parse(readFileSync(packageFile, 'utf8'))
const changelog = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8')
const notesFolder = new URL('../build/', import.meta.url)
mkdirSync(notesFolder, { recursive: true })
writeFileSync(
  new URL('update-release-notes.md', notesFolder),
  extractChangelogSection(changelog, `v${version}`) ?? ''
)

const envPath = new URL('../../../.env', import.meta.url)
const localEnv = existsSync(envPath) ? parseEnv(readFileSync(envPath, 'utf8')) : {}
const env = { ...process.env }
for (const [key, value] of Object.entries(localEnv)) {
  if (/^(APPLE_|CSC_)/u.test(key) && value) env[key] ??= value
}

const cli = fileURLToPath(import.meta.resolve('electron-builder/cli.js'))
const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], {
  env,
  stdio: 'inherit'
})
if (result.error) throw result.error
if (result.status === 0) {
  const distDir = fileURLToPath(new URL('../dist/', import.meta.url))
  const generated = join(distDir, 'latest-mac.yml')
  const manifest = join(distDir, 'latest-macOS.yml')
  if (existsSync(generated)) {
    rmSync(manifest, { force: true })
    renameSync(generated, manifest)
  }
}
process.exitCode = result.status ?? 1
