import { diagnosticErrorCode, writeDiagnosticLog } from '@cowoo/shared'
import {
  WINDOWS_PRIVATE_DATA_EXIT_CODE,
  WindowsPrivateDataError
} from '@cowoo/shared/windows-private-data'
import { startDaemonServer } from './server/daemon-http-server.js'
import { resolveCowooPaths } from './paths/cowoo-paths.js'
import { createDaemonLog } from './server/daemon-log.js'
import { prepareWindowsDaemonStorage } from './server/daemon-runtime-file.js'

const paths = resolveCowooPaths()
const log = createDaemonLog(paths.rootDir)
let storageReady = false
const shutdown = Promise.withResolvers<'SIGINT' | 'SIGTERM' | 'desktop_disconnect'>()
process.once('SIGINT', () => shutdown.resolve('SIGINT'))
process.once('SIGTERM', () => shutdown.resolve('SIGTERM'))
if (process.send) {
  process.once('disconnect', () => shutdown.resolve('desktop_disconnect'))
  if (!process.connected) shutdown.resolve('desktop_disconnect')
}

async function main(): Promise<void> {
  prepareWindowsDaemonStorage(paths)
  storageReady = true
  const portEnv = process.env['COWOO_DAEMON_PORT']
  const parsedPort = portEnv ? Number.parseInt(portEnv, 10) : 0
  log.write({ event: 'starting' })
  const daemon = await startDaemonServer({
    port: Number.isFinite(parsedPort) && parsedPort >= 0 ? parsedPort : 0,
    log: log.write
  })

  log.write({ event: 'listening', port: daemon.port })

  writeDiagnosticLog(console.info, 'daemon', 'listening', { port: daemon.port })

  const signal = await shutdown.promise
  log.write({ event: 'stopping', signal })
  await daemon.close()
  await log.close()
  process.exit(0)
}

process.on('uncaughtExceptionMonitor', (error) => {
  writeDiagnosticLog(console.error, 'daemon', 'process_failed', {
    code: diagnosticErrorCode(error)
  })
})

void main().catch(async (error) => {
  const code = diagnosticErrorCode(error)
  if (storageReady) {
    log.write({ event: 'startup_failed', code })
    await log.close()
  }
  writeDiagnosticLog(console.error, 'daemon', 'startup_failed', { code })
  process.exit(error instanceof WindowsPrivateDataError ? WINDOWS_PRIVATE_DATA_EXIT_CODE : 1)
})
