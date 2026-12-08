import { diagnosticErrorCode, writeDiagnosticLog } from '@cowoo/shared'
import { startDaemonServer } from './server/daemon-http-server.js'
import { resolveCowooPaths } from './paths/cowoo-paths.js'
import { createDaemonLog } from './server/daemon-log.js'

const log = createDaemonLog(resolveCowooPaths().rootDir)

async function main(): Promise<void> {
  const portEnv = process.env['COWOO_DAEMON_PORT']
  const parsedPort = portEnv ? Number.parseInt(portEnv, 10) : 0
  log.write({ event: 'starting' })
  const daemon = await startDaemonServer({
    port: Number.isFinite(parsedPort) && parsedPort >= 0 ? parsedPort : 0,
    log: log.write
  })

  log.write({ event: 'listening', port: daemon.port })

  writeDiagnosticLog(console.info, 'daemon', 'listening', { port: daemon.port })

  const shutdown = async (signal: 'SIGINT' | 'SIGTERM') => {
    log.write({ event: 'stopping', signal })
    await daemon.close()
    await log.close()
    process.exit(0)
  }

  process.once('SIGINT', () => void shutdown('SIGINT'))
  process.once('SIGTERM', () => void shutdown('SIGTERM'))
}

process.on('uncaughtExceptionMonitor', (error) => {
  writeDiagnosticLog(console.error, 'daemon', 'process_failed', {
    code: diagnosticErrorCode(error)
  })
})

void main().catch(async (error) => {
  const code = diagnosticErrorCode(error)
  log.write({ event: 'startup_failed', code })
  await log.close()
  writeDiagnosticLog(console.error, 'daemon', 'startup_failed', { code })
  process.exit(1)
})
