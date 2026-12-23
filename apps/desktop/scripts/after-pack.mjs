import { cpSync, existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Arch } from 'electron-builder'
import { buildMacScreenHelper } from './build-mac-screen-helper.mjs'
import { stageReleaseNotesResource } from './release-notes-resource.mjs'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const desktopDir = resolve(scriptDir, '..')
const stagedDaemonDir = resolve(desktopDir, 'build/daemon')

export default async function afterPack(context) {
  if (!existsSync(resolve(stagedDaemonDir, 'dist/index.js'))) {
    throw new Error(
      `Staged daemon bundle not found at ${stagedDaemonDir}. Run "pnpm --filter @cowoo/desktop stage:daemon" first.`
    )
  }

  const productFilename = context.packager.appInfo.productFilename
  const resourcesDir =
    context.electronPlatformName === 'darwin'
      ? join(context.appOutDir, `${productFilename}.app`, 'Contents', 'Resources')
      : join(context.appOutDir, 'resources')

  if (context.electronPlatformName === 'darwin') {
    buildMacScreenHelper(join(resourcesDir, 'bin', 'cowoo-screen-helper'), Arch[context.arch])
  }

  const targetDaemonDir = join(resourcesDir, 'daemon')
  rmSync(targetDaemonDir, { recursive: true, force: true })
  cpSync(stagedDaemonDir, targetDaemonDir, {
    recursive: true,
    verbatimSymlinks: true
  })

  const releaseNotes = stageReleaseNotesResource({
    desktopDir,
    resourcesDir,
    version: context.packager.appInfo.version
  })
  if (releaseNotes) {
    console.log(`[after-pack] embedded release notes into ${releaseNotes}`)
  }

  if (context.electronPlatformName === 'win32') {
    const uninstallCommands = readdirSync(context.appOutDir, { withFileTypes: true })
      .toSorted((a, b) => a.name.localeCompare(b.name, 'en'))
      .map((entry) => {
        if (entry.name.toLowerCase() === 'data' || !/^[A-Za-z0-9_. -]+$/.test(entry.name)) {
          throw new Error('Invalid Windows program file for the uninstaller: ' + entry.name)
        }
        const command = entry.isDirectory() ? 'RMDir /r' : 'Delete'
        return command + ' "$INSTDIR\\' + entry.name + '"'
      })
    writeFileSync(
      resolve(stagedDaemonDir, '../windows-uninstall-files.nsh'),
      uninstallCommands.join('\n') + '\n'
    )
  }

  console.log(`[after-pack] embedded daemon bundle into ${targetDaemonDir}`)
}
