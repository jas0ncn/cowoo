import { randomBytes, randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import {
  DAEMON_LOG_DIRECTORY,
  DaemonRuntimeInfoSchema,
  type DaemonRuntimeInfo
} from '@cowoo/shared'
import { ensureWindowsPrivateData } from '@cowoo/shared/windows-private-data'
import type { CowooPaths } from '../paths/cowoo-paths.js'

export function generateDaemonToken(): string {
  return randomBytes(32).toString('hex')
}

export function prepareWindowsDaemonStorage(paths: CowooPaths): void {
  ensureWindowsPrivateData(
    [
      paths.rootDir,
      dirname(paths.daemonRuntimeFile),
      join(paths.rootDir, DAEMON_LOG_DIRECTORY),
      join(paths.rootDir, 'engines'),
      paths.globalAgentsDir,
      paths.projectsDir,
      paths.threadsDir
    ],
    [paths.daemonRuntimeFile, paths.dbFile, paths.dbFile + '-wal', paths.dbFile + '-shm']
  )
}

export function writeDaemonRuntimeFile(filePath: string, info: DaemonRuntimeInfo): void {
  const directory = dirname(filePath)
  mkdirSync(directory, { recursive: true })
  const staged = join(directory, `.daemon-runtime-${randomUUID()}`)
  try {
    writeFileSync(staged, `${JSON.stringify(info, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600
    })
    if (process.platform !== 'win32') chmodSync(staged, 0o600)
    renameSync(staged, filePath)
  } finally {
    rmSync(staged, { force: true })
  }
}

export function readDaemonRuntimeFile(filePath: string): DaemonRuntimeInfo | null {
  if (!existsSync(filePath)) {
    return null
  }
  try {
    const parsed = DaemonRuntimeInfoSchema.safeParse(JSON.parse(readFileSync(filePath, 'utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function removeDaemonRuntimeFileIfOwned(filePath: string, expectedPid: number): void {
  const current = readDaemonRuntimeFile(filePath)
  if (current && current.pid === expectedPid) {
    rmSync(filePath, { force: true })
  }
}
