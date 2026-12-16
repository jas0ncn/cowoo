import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { buildMacScreenHelper } from './build-mac-screen-helper.mjs'

const DEV_DISPLAY_NAME = 'Cowoo Dev'
const DEV_BUNDLE_ID = 'dev.cowoo.desktop.dev'
const DEV_HELPER_BUNDLE_ID = `${DEV_BUNDLE_ID}.helper`

// Never inherit ELECTRON_RUN_AS_NODE from Electron-hosted terminals.
delete process.env['ELECTRON_RUN_AS_NODE']

const desktopRoot = resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)

function setPlistValue(plistPath, key, value) {
  if (!existsSync(plistPath)) {
    return
  }
  try {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${value}`, plistPath], {
      stdio: 'ignore'
    })
  } catch {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :${key} string ${value}`, plistPath], {
      stdio: 'ignore'
    })
  }
}

function prepareMacosDevBundle() {
  const electronPkgPath = require.resolve('electron/package.json', { paths: [desktopRoot] })
  const electronPkg = JSON.parse(readFileSync(electronPkgPath, 'utf8'))
  const sourceApp = join(dirname(electronPkgPath), 'dist', 'Electron.app')
  if (!existsSync(sourceApp)) {
    return null
  }

  const cacheDir = join(desktopRoot, '.cache', 'dev-bundle')
  const targetApp = join(cacheDir, `${DEV_DISPLAY_NAME}.app`)
  const executablePath = join(targetApp, 'Contents', 'MacOS', 'Electron')
  const markerPath = join(cacheDir, 'bundle-version.txt')
  const iconPath = join(desktopRoot, 'resources', 'icons', 'cowoo.icns')
  const bundleIconPath = join(targetApp, 'Contents', 'Resources', 'cowoo.icns')
  const iconHash = createHash('sha256').update(readFileSync(iconPath)).digest('hex')
  const expectedMarker = `${electronPkg.version}:${DEV_BUNDLE_ID}:${DEV_DISPLAY_NAME}:${iconHash}`

  if (
    existsSync(executablePath) &&
    existsSync(bundleIconPath) &&
    existsSync(markerPath) &&
    readFileSync(markerPath, 'utf8').trim() === expectedMarker
  ) {
    return executablePath
  }

  rmSync(cacheDir, { recursive: true, force: true })
  mkdirSync(cacheDir, { recursive: true })

  // Use APFS copy-on-write clone when available so the dev bundle costs near-zero disk space.
  try {
    execFileSync('/bin/cp', ['-cR', sourceApp, targetApp], { stdio: 'ignore' })
  } catch {
    execFileSync('/bin/cp', ['-R', sourceApp, targetApp], { stdio: 'inherit' })
  }

  const mainPlist = join(targetApp, 'Contents', 'Info.plist')
  copyFileSync(iconPath, bundleIconPath)
  setPlistValue(mainPlist, 'CFBundleIconFile', 'cowoo.icns')
  setPlistValue(mainPlist, 'CFBundleName', DEV_DISPLAY_NAME)
  setPlistValue(mainPlist, 'CFBundleDisplayName', DEV_DISPLAY_NAME)
  setPlistValue(mainPlist, 'CFBundleIdentifier', DEV_BUNDLE_ID)

  const helperPlist = join(
    targetApp,
    'Contents',
    'Frameworks',
    'Electron Helper.app',
    'Contents',
    'Info.plist'
  )
  setPlistValue(helperPlist, 'CFBundleIdentifier', DEV_HELPER_BUNDLE_ID)

  try {
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', targetApp], {
      stdio: 'ignore'
    })
  } catch (error) {
    console.warn(
      '[cowoo-dev] ad-hoc codesign failed:',
      error instanceof Error ? error.message : error
    )
  }

  writeFileSync(markerPath, `${expectedMarker}\n`, 'utf8')
  return executablePath
}

const env = { ...process.env }
const repoRoot = resolve(desktopRoot, '../..')
const envFile = join(repoRoot, '.env')
if (env['COWOO_DAEMON_PORT'] === undefined && existsSync(envFile)) {
  const port = parseEnv(readFileSync(envFile, 'utf8'))['COWOO_DAEMON_PORT']
  if (port !== undefined) env['COWOO_DAEMON_PORT'] = port
}

// Dev Electron spawns packages/daemon/dist, which imports the built workspace packages,
// so build every package it depends on before launch and keep them compiling.
const tscPackages = [
  '--filter',
  '@cowoo/shared',
  '--filter',
  '@cowoo/connector',
  '--filter',
  '@cowoo/agent-engine',
  '--filter',
  '@cowoo/daemon'
]
execFileSync('pnpm', [...tscPackages, 'run', 'build'], { cwd: repoRoot, stdio: 'inherit' })
const tscWatch = spawn(
  'pnpm',
  [
    ...tscPackages,
    '--parallel',
    'exec',
    'tsc',
    '-p',
    'tsconfig.json',
    '--watch',
    '--preserveWatchOutput'
  ],
  { cwd: repoRoot, stdio: 'inherit' }
)
// Resolving Electron through its entry point downloads the runtime on first launch.
env['ELECTRON_EXEC_PATH'] ||= require('electron')
if (process.platform === 'darwin') {
  buildMacScreenHelper(join(desktopRoot, '.cache/screen-helper/cowoo-screen-helper'))
  const customExecPath = prepareMacosDevBundle()
  if (customExecPath) {
    env['ELECTRON_EXEC_PATH'] = customExecPath
  }
}

const electronViteBin = join(desktopRoot, 'node_modules', '.bin', 'electron-vite')
const child = spawn(electronViteBin, ['dev', ...process.argv.slice(2)], {
  cwd: desktopRoot,
  env,
  stdio: 'inherit'
})

child.on('exit', (code, signal) => {
  tscWatch.kill('SIGTERM')
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 0)
})
