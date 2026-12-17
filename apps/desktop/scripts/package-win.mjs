import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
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
const args = process.argv.slice(2)
if (process.env.COWOO_WINDOWS_PRODUCTION === '1') {
  const signers = process.env.COWOO_WINDOWS_UPDATE_SIGNERS?.split(',') ?? []
  if (!signers.length || !signers.every((value) => /^[a-f0-9]{64}$/i.test(value.trim()))) {
    throw new Error('Set COWOO_WINDOWS_UPDATE_SIGNERS to the release certificate fingerprints.')
  }
  if (!process.env.WIN_CSC_LINK || !process.env.WIN_CSC_KEY_PASSWORD) {
    throw new Error('Set the Windows signing certificate and password for production packaging.')
  }
  args.push('--config.win.forceCodeSigning=true')
}
const result = spawnSync(process.execPath, [cli, ...args], { stdio: 'inherit' })
if (result.error) throw result.error
if (result.status === 0) {
  const distDir = fileURLToPath(new URL('../dist/', import.meta.url))
  const generated = join(distDir, 'latest.yml')
  const manifest = join(distDir, 'latest-Windows.yml')
  if (existsSync(generated)) {
    rmSync(manifest, { force: true })
    renameSync(generated, manifest)
  }
}
process.exitCode = result.status ?? 1
