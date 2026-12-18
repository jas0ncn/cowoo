import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const desktopDir = resolve(scriptDir, '..')
const repoRoot = resolve(desktopDir, '../..')
const daemonDir = resolve(repoRoot, 'packages/daemon')
const packages = ['shared', 'connector', 'agent-engine', 'cli']
const stageDir = resolve(desktopDir, 'build/daemon')

function ensureBuilt(pathToCheck, hint) {
  if (!existsSync(pathToCheck)) {
    throw new Error(`Missing build artifact: ${pathToCheck}. ${hint}`)
  }
}

ensureBuilt(resolve(daemonDir, 'dist/index.js'), 'Run "pnpm build" before staging the daemon.')
for (const name of packages) {
  ensureBuilt(
    resolve(repoRoot, 'packages', name, 'dist/index.js'),
    'Run "pnpm build" before staging the daemon.'
  )
}

rmSync(stageDir, { recursive: true, force: true })
mkdirSync(stageDir, { recursive: true })

// Invoke pnpm's JavaScript entry with Node and standalone binaries directly.
const pnpmEntry = process.env.npm_execpath
if (!pnpmEntry)
  throw new Error('Run daemon staging through pnpm so its executable can be resolved.')
const pnpmArgs = [
  '--filter',
  '@cowoo/daemon',
  'deploy',
  '--legacy',
  '--prod',
  '--config.node-linker=hoisted',
  stageDir
]
const javascriptPnpm = /\.(?:[cm])?js$/i.test(pnpmEntry)
execFileSync(
  javascriptPnpm ? process.execPath : pnpmEntry,
  javascriptPnpm ? [pnpmEntry, ...pnpmArgs] : pnpmArgs,
  { cwd: repoRoot, stdio: 'inherit' }
)

// Guarantee fresh dist/ outputs are present in the staged daemon and workspace dependencies.
const stagedDaemonDist = resolve(stageDir, 'dist')
rmSync(stagedDaemonDist, { recursive: true, force: true })
cpSync(resolve(daemonDir, 'dist'), stagedDaemonDist, { recursive: true })

for (const name of packages) {
  const stagedPackage = resolve(stageDir, 'node_modules/@cowoo', name)
  if (existsSync(stagedPackage) && !existsSync(resolve(stagedPackage, 'dist/index.js'))) {
    cpSync(resolve(repoRoot, 'packages', name, 'dist'), resolve(stagedPackage, 'dist'), {
      recursive: true
    })
  }

  ensureBuilt(resolve(stagedPackage, 'dist/index.js'), `Staged ${name} entry missing.`)
}

// Strip source files and workspace metadata from the staged daemon bundle to keep the DMG lean.
for (const removable of [
  'src',
  'tsconfig.json',
  'tsconfig.tsbuildinfo',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml'
]) {
  rmSync(resolve(stageDir, removable), { recursive: true, force: true })
}

// Declaration files and their maps are only consumed by TypeScript tooling.
function stripDeclarations(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name)
    if (entry.isDirectory()) stripDeclarations(path)
    else if (entry.isFile() && /\.d\.(?:ts|cts|mts)(?:\.map)?$/.test(entry.name)) rmSync(path)
  }
}

stripDeclarations(stageDir)

ensureBuilt(resolve(stageDir, 'dist/index.js'), 'Staged daemon entry missing.')
ensureBuilt(
  resolve(stageDir, 'dist/mcp/cowoo-mcp-stdio-shim.js'),
  'Staged Cowoo MCP stdio shim missing.'
)
ensureBuilt(
  resolve(stageDir, 'node_modules/@cowoo/cli/dist/bin.js'),
  'Staged Cowoo CLI bin entry missing.'
)

console.log(`[stage-daemon] staged self-contained daemon at ${stageDir}`)
